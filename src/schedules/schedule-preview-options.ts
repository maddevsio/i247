import { maximumDigestBudgetMs, maximumIntervalSeconds } from '../config/schedule-config.js';
import type { SensorDiagnostic } from '../sensors/sensor-diagnostics.js';
import { millisecondsPerSecond } from '../model/time-units.js';
import { copyConfigSource } from '../config/config-source.js';
import { defaultSensorTimeoutMs, sensorConfigSchema } from '../config/sensor-config.js';
import type { FactoryConfig } from '../config/config.js';
import { durationMilliseconds } from '../config/config-durations.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { builtinSensors } from '../sensors/builtin-sensors.js';

export function previewOverrides(input: string | undefined, sensors: string[]) {
  const entries = new Map<string, number>();
  if (input === undefined) return entries;
  const allowed = new Set(['interval', 'digestBudget', ...sensors.map(id => `sensors.${id}.timeout`)]);
  for (const pair of input.split(',')) {
    const [key, value, extra] = pair.split('=').map(part => part.trim());
    const duration = durationMilliseconds(value);
    if (!duration || extra !== undefined) throw new VerbRefusal(`Invalid preview override: ${key || '(empty key)'} requires a positive duration`);
    if (!allowed.has(key)) throw new VerbRefusal(`Unknown preview override: ${key}`);
    if (entries.has(key)) throw new VerbRefusal(`Duplicate preview override: ${key}`);
    entries.set(key, duration);
  }
  return entries;
}

export function requirePreviewableSensors(config: FactoryConfig, sensors: string[]) {
  for (const id of sensors) {
    if (config.sensors?.[id]?.enabled === false) continue;
    if (!Object.hasOwn(builtinSensors, id) || config.sensors?.[id]?.command || opaqueSource(config, id)) {
      throw new VerbRefusal(`Sensor ${id} has no trusted read-only preview path`);
    }
  }
}

const schedulingCommandSensors = new Set(['thread-observation', 'message-load', 'coordinator-turn-rate']);

function opaqueSource(config: FactoryConfig, id: string) {
  if (id === 'capacity') return Boolean(config.capacitySource);
  const command = config.scheduling?.command;
  return schedulingCommandSensors.has(id) && command !== undefined && (command.length !== 1 || command[0] !== 't3');
}

export type SensorSchedule = Extract<NonNullable<FactoryConfig['scheduling']>['schedules'][string], { backend: 'i247' }>;

export function previewTiming(config: FactoryConfig, schedule: SensorSchedule, input?: string) {
  const overrides = previewOverrides(input, schedule.contents.sensors);
  const interval = overrides.get('interval');
  const timing = schedule.timing;
  if (interval !== undefined && (timing.kind !== 'interval' || interval % millisecondsPerSecond !== 0 || interval > maximumIntervalSeconds * millisecondsPerSecond)) {
    throw new VerbRefusal('Preview interval requires an interval schedule and whole seconds up to one year');
  }
  const digestBudgetMs = overrides.get('digestBudget') ?? schedule.digestBudgetMs;
  if (digestBudgetMs !== undefined && digestBudgetMs > maximumDigestBudgetMs) throw new VerbRefusal('Preview digestBudget exceeds 20 minutes');
  const sensors = { ...config.sensors };
  const effective = {
    interval: timing.kind === 'interval' ? effectiveValue('interval', timing.intervalSeconds * millisecondsPerSecond, overrides) : null,
    digestBudget: effectiveValue('digestBudget', schedule.digestBudgetMs, overrides),
    sensors: Object.fromEntries(schedule.contents.sensors.map(id => {
      const key = `sensors.${id}.timeout`;
      const configured = sensors[id]?.timeoutMs;
      if (overrides.has(key)) {
        const parsed = sensorConfigSchema.safeParse({ ...sensors[id], enabled: sensors[id]?.enabled ?? previewSensorEnabled(id), timeoutMs: overrides.get(key) });
        if (!parsed.success) throw new VerbRefusal(`Invalid preview sensor timeout: ${key}`);
        sensors[id] = parsed.data;
      }
      return [id, effectiveValue(key, configured, overrides, defaultSensorTimeoutMs)];
    })),
  };
  const settings: SensorSchedule = { ...schedule, digestBudgetMs, timing: interval === undefined ? timing : { kind: 'interval', intervalSeconds: interval / millisecondsPerSecond } };
  return { config: copyConfigSource(config, { ...config, sensors }), settings, effective };
}

function previewSensorEnabled(id: string) {
  const builtin = builtinSensors[id as keyof typeof builtinSensors];
  return !builtin || !('defaultEnabled' in builtin) || builtin.defaultEnabled;
}

function effectiveValue(key: string, configured: number | undefined, overrides: Map<string, number>, fallback: number | null = null) {
  const override = overrides.get(key);
  if (override !== undefined) return { milliseconds: override, source: 'override' };
  if (configured !== undefined) return { milliseconds: configured, source: 'config' };
  return { milliseconds: fallback, source: 'default' };
}

export type Preview = { id: string; force?: boolean; diagnostics?: boolean; override?: string };
export type PreviewResult = { id: string; effective: ReturnType<typeof previewTiming>['effective'];
  omittedSensors?: string[]; audiences: { role: string; reason: string }[]; diagnostics?: (SensorDiagnostic & { omitted?: true })[] };

export function selectPreview(config: FactoryConfig, work: [string, SensorSchedule][], preview: Preview) {
  const declaration = work.find(([id]) => id === preview.id);
  if (!declaration) throw new VerbRefusal(`Schedule ${preview.id} must be an enabled i247 sensor schedule`);
  const timing = previewTiming(config, declaration[1], preview.override);
  const result: PreviewResult = { id: preview.id, effective: timing.effective, audiences: [],
    ...(preview.diagnostics ? { diagnostics: [] } : {}) };
  return { config: timing.config, work: [[preview.id, timing.settings]] as [string, SensorSchedule][], preview: result };
}

export function previewAudiences(preview: PreviewResult | undefined, roles: string[], reason: string) {
  for (const role of roles) preview?.audiences.push({ role, reason });
}
