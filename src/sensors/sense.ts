import { durationBrief } from './duration-brief.js';
import { sensorProcess } from './sensor-process.js';
import { timingBrief } from './timing-summary.js';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { builtinSensors } from './builtin-sensors.js';
import { sensorConfigSchema, type SensorConfig } from './sensor-config.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

const commandOutput = z.record(z.string(), z.json());

function commandData(command: string[], cwd: string) {
  return JSON.parse(execFileSync(command[0], command.slice(1), {
    cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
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
  if (!Object.hasOwn(config.projects, project)) throw new VerbRefusal('Unknown project');
  const configured = config.projects[project].sensors ?? {};
  const registry = { ...Object.fromEntries(Object.keys(builtinSensors).map(id => [id, sensorConfigSchema.parse({})])), ...configured };
  if (sensor && !Object.hasOwn(registry, sensor)) throw new VerbRefusal(`Unknown sensor: ${sensor}`);
  const selected = Object.entries(registry).filter(([id, settings]) => (!sensor || sensor === id) && settings.enabled && (!role || !settings.audience.length || settings.audience.includes(role)));
  const sensors = await Promise.all(selected.map(async ([id, settings]) => {
    const builtin = Object.hasOwn(builtinSensors, id) ? builtinSensors[id as keyof typeof builtinSensors] : undefined;
    if (!settings.command && !builtin) throw new VerbRefusal(`Sensor ${id} requires a command`);
    const schema = settings.command ? commandOutput : builtin!.schema;
    let data;
    try {
      data = schema.parse(!sensor ? await sensorProcess(config, project, id) : settings.command ? commandData(settings.command, config.projects[project].root) : await builtin!.read(config, project));
    } catch (error) {
      if (sensor) throw error;
      return { id, audience: settings.audience, schema: z.toJSONSchema(schema), data: null, status: error instanceof Error && 'killed' in error && error.killed ? 'pending/slow' : 'unavailable', actNow: null, thresholds: [] };
    }
    const thresholds = crossedThresholds(data, settings.thresholds);
    return { id, audience: settings.audience, schema: z.toJSONSchema(schema), data, status: 'observed', actNow: thresholds.length > 0, thresholds };
  }));
  return { version: 1, kind: 'sense', project, observedAt: new Date().toISOString(), sensors };
}

function keyNumbers(data: unknown, prefix = ''): string[] {
  if (data === null || typeof data !== 'object') return [];
  return Object.entries(data).flatMap(([key, value]) => {
    const path = prefix + key;
    if (typeof value === 'number') return [`${path}=${key.endsWith('Ms') || key.endsWith('_ms') ? durationBrief(value) : value}`];
    if (Array.isArray(value)) return [`${path}=${value.length}`];
    return keyNumbers(value, `${path}.`);
  });
}

export function renderSense(report: Awaited<ReturnType<typeof sense>>) {
  return report.sensors.map(sensor => `${sensor.id}: ${sensor.status === 'observed' ? timingBrief(sensor.id, sensor.data!) ?? (keyNumbers(sensor.data).slice(0, 6).join(' ') || 'observed') : sensor.status} · act-now=${sensor.actNow === null ? 'unknown' : sensor.actNow ? 'yes' : 'no'}\n`).join('');

}
