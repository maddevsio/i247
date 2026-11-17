import { threadObservationForAudience } from './thread-observation/sensor.js';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { observationAudience } from './thread-observation/subjects.js';
import { builtinSensors } from './builtin-sensors.js';
import { sensorProcess } from './sensor-process.js';
import { sensorConfigSchema, type SensorConfig } from '../config/sensor-config.js';

import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';

const commandOutput = z.record(z.string(), z.json());

function commandData(command: string[], cwd: string) {
  const resolved = cliCommand(command);
  return JSON.parse(execFileSync(resolved[0], resolved.slice(1), {
    cwd, env: nodeEnvironment(), encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  }));
}

function crossedThresholds(data: unknown, thresholds: SensorConfig['thresholds']) {
  return thresholds.flatMap(threshold => {
    let value: unknown = data;
    for (const key of threshold.path.split('.')) value = value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    return typeof value === 'number' && value > threshold.above ? [{ ...threshold, value }] : [];
  });
}

/** One observation per selected sensor; no schedules, writes or inferred missing values. */
export async function sense(config: FactoryConfig, project: string, sensor?: string, role?: string) {
  if (!(config.id === project)) throw new VerbRefusal('Unknown project');
  const configured = config.sensors ?? {};
  const registry = { ...Object.fromEntries(Object.entries(builtinSensors).map(([id, builtin]) => [id, sensorConfigSchema.parse({ enabled: 'defaultEnabled' in builtin ? builtin.defaultEnabled : true })])), ...configured };
  if (sensor && !Object.hasOwn(registry, sensor)) throw new VerbRefusal(`Unknown sensor: ${sensor}`);
  const selected = Object.entries(registry).filter(([id, settings]) => (!sensor || sensor === id) && settings.enabled && (id !== 'thread-observation' || !role || observationAudience(config, settings.audience).includes(role)) && (!role || !settings.audience.length || settings.audience.includes(role)));
  const sensors = await Promise.all(selected.map(async ([id, settings]) => {
    const builtin = Object.hasOwn(builtinSensors, id) ? builtinSensors[id as keyof typeof builtinSensors] : undefined;
    if (!settings.command && !builtin) throw new VerbRefusal(`Sensor ${id} requires a command`);
    const schema = settings.command ? commandOutput : builtin!.schema;
    let data;
    try {
      data = schema.parse(!sensor ? await sensorProcess(config, project, id) : settings.command ? commandData(settings.command, config.root) : await builtin!.read(config, project));
    } catch (error) {
      if (sensor) throw error;
      return { id, audience: settings.audience, schema: z.toJSONSchema(schema), data: null, status: error instanceof Error && 'killed' in error && error.killed ? 'pending/slow' : 'unavailable', actNow: null, thresholds: [] };
    }
    if (id === 'thread-observation') data = commandOutput.parse(threadObservationForAudience(data, role));
    const thresholds = crossedThresholds(data, settings.thresholds);
    return { id, audience: settings.audience, schema: z.toJSONSchema(schema), data, status: 'observed', actNow: thresholds.length > 0 ? true : id === 'thread-observation' ? null : false, thresholds };
  }));
  return { version: 1, kind: 'sense', project, observedAt: new Date().toISOString(), sensors };
}

export { renderSense } from './sense-render.js';
