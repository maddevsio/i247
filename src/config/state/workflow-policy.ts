import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { copyConfigSource } from '../config-source.js';
import { sensorConfigSchema } from '../sensor-config.js';
import type { FactoryConfig } from '../config.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

const hostSensor = 'host-load';
const loadPath = 'load5';

const hostConfig = z.object({ root: z.string(), sensor: sensorConfigSchema.nullable() });
const storedPolicy = z.object({
  revision: z.int().positive(),
  contract: z.string(),
  above: z.number().nullable(),
  host_config: z.string().transform(encoded => hostConfig.parse(JSON.parse(encoded))),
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
  const settings = sensor ? { ...sensor, thresholds: sensor.thresholds.filter(row => row.path !== loadPath) } : null;
  const compatibility = settings ? { ...config, sensors: { ...config.sensors, [hostSensor]: settings } } : config;
  const contract = createHash('sha256').update(orderedJson(compatibility)).digest('hex');
  return { contract, above: load[0]?.above ?? null, host: { root: config.root, sensor: settings } };
}

export function readWorkflowPolicy(database: DatabaseSync, revision?: number) {
  const row = revision === undefined
    ? database.prepare('SELECT revision, contract, above, host_config FROM management_policy ORDER BY revision DESC LIMIT 1').get()
    : database.prepare('SELECT revision, contract, above, host_config FROM management_policy WHERE revision = ?').get(revision);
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
    'INSERT INTO management_policy (contract, above, host_config) VALUES (?, ?, ?) RETURNING revision, contract, above, host_config',
  ).get(desired.contract, desired.above, JSON.stringify(desired.host)));
}

export function applyWorkflowPolicy(config: FactoryConfig, active: WorkflowPolicy) {
  const { root, sensor } = active.host_config;
  if (root !== config.root) throw new VerbRefusal('The active host-load policy belongs to a different project root.');
  const sensors = { ...config.sensors };
  if (!sensor) {
    delete sensors[hostSensor];
  } else {
    const thresholds = active.above === null ? sensor.thresholds : [...sensor.thresholds, { path: loadPath, above: active.above }];
    sensors[hostSensor] = { ...sensor, thresholds };
  }
  return copyConfigSource(config, { ...config, sensors });
}
