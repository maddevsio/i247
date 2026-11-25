import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { copyConfigSource } from '../config-source.js';
import { sensorConfigSchema } from '../sensor-config.js';
import type { FactoryConfig } from '../config.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

const hostSensor = 'host-load';
const loadPath = 'load5';

const storedPolicy = z.object({
  revision: z.int().positive(),
  contract: z.string(),
  above: z.number().nullable(),
});

export type WorkflowPolicy = z.infer<typeof storedPolicy>;

function orderedJson(value: unknown) {
  return JSON.stringify(value, (_key, field: unknown) => {
    if (!field || typeof field !== 'object' || Array.isArray(field)) return field;
    return Object.fromEntries(Object.entries(field).sort(([left], [right]) => left.localeCompare(right)));
  });
}

function selectedPolicy(config: FactoryConfig) {
  const sensor = config.sensors?.[hostSensor];
  const load = sensor?.thresholds.filter(row => row.path === loadPath) ?? [];
  if (load.length > 1) throw new VerbRefusal('Configure only one host-load load5 threshold before starting or reloading management.');
  const compatibility = sensor ? {
    ...config,
    sensors: { ...config.sensors, [hostSensor]: { ...sensor, thresholds: sensor.thresholds.filter(row => row.path !== loadPath) } },
  } : config;
  const contract = createHash('sha256').update(orderedJson(compatibility)).digest('hex');
  return { contract, above: load[0]?.above ?? null };
}

export function readWorkflowPolicy(database: DatabaseSync, revision?: number) {
  const row = revision === undefined
    ? database.prepare('SELECT revision, contract, above FROM management_policy ORDER BY revision DESC LIMIT 1').get()
    : database.prepare('SELECT revision, contract, above FROM management_policy WHERE revision = ?').get(revision);
  return row ? storedPolicy.parse(row) : null;
}

export function writeWorkflowPolicy(database: DatabaseSync, config: FactoryConfig, initializing = false) {
  const previous = readWorkflowPolicy(database);
  if (initializing && previous) return previous;
  const desired = selectedPolicy(config);
  if (previous && previous.contract !== desired.contract) {
    throw new VerbRefusal('Reload can only change the host-load load5 threshold in this installation.');
  }
  if (previous?.above === desired.above) return previous;
  return storedPolicy.parse(database.prepare(
    'INSERT INTO management_policy (contract, above) VALUES (?, ?) RETURNING revision, contract, above',
  ).get(desired.contract, desired.above));
}

export function applyWorkflowPolicy(config: FactoryConfig, active: WorkflowPolicy) {
  const sensor = config.sensors?.[hostSensor];
  if (!sensor && active.above === null) return config;
  const settings = sensor ?? sensorConfigSchema.parse({});
  const untouched = settings.thresholds.filter(value => value.path !== loadPath);
  const thresholds = active.above === null ? untouched : [...untouched, { path: loadPath, above: active.above }];
  return copyConfigSource(config, { ...config, sensors: { ...config.sensors, [hostSensor]: { ...settings, thresholds } } });
}
