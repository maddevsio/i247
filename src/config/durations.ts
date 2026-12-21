import { millisecondsPerSecond, millisecondsPerMinute, millisecondsPerHour, millisecondsPerDay } from '../model/time-units.js';
import { configProblem } from './diagnostics.js';

const units = { ms: 1, s: millisecondsPerSecond, m: millisecondsPerMinute, h: millisecondsPerHour, d: millisecondsPerDay };
const milliseconds = 1;
const minutes = units.m;
const hours = units.h;
const days = units.d;

const fields = [
  ['ci', { staleQueuedMinutes: minutes }],
  ['policy', { ciWaitInitialMs: milliseconds, ciWaitMaxMs: milliseconds, ciWaitTimeoutMs: milliseconds, capacityReuseMs: milliseconds, capacityFreshMs: milliseconds, capacityHistoryMs: milliseconds }],
  ['tasks.stall', { afterHours: hours }],
  ['delivery.queue', { gitTimeoutMs: milliseconds, ciPollIntervalMs: milliseconds, ciWaitTimeoutMs: milliseconds }],
  ['github.readiness', { progressLimitMs: milliseconds }],
  ['githubReadiness', { progressLimitMs: milliseconds }],
  ['capacity.throttle.providers.*.windows[]', { windowMinutes: minutes }],
  ['verification.*', { timeoutMs: milliseconds }],
  ['scheduling.schedules.*.timing', { intervalSeconds: millisecondsPerSecond }],
  ['scheduling.schedules.*', { digestBudgetMs: milliseconds }],
  ['sensors.*', { timeoutMs: milliseconds, waitingMinutes: minutes, windowDays: days, historyDays: days }],
  ['sensors.*.briefing', { timeoutMs: milliseconds }],
  ['sensors.*.threadObservation', { freshnessMs: milliseconds }],
] as const;

function durationName(internal: string) {
  return internal.replace(/(?:Ms|Minutes|Hours|Days|Seconds)$/, '');
}

/** Map the schema's legacy numeric paths to their YAML duration spellings. */
export function durationReferencePaths() {
  return fields.flatMap(([path, keys]) => Object.keys(keys).map(key => ({
    legacy: `${path}.${key}`, readable: `${path}.${durationName(key)}`,
  }))).concat({ legacy: 'scheduling.schedules.*.timing.intervalSeconds', readable: 'scheduling.schedules.*.interval' });
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

function normalizeScheduleIntervals(value: unknown) {
  const schedules = record(record(record(value)?.scheduling)?.schedules);
  for (const [id, entry] of Object.entries(schedules ?? {})) {
    const schedule = record(entry);
    if (!schedule || !Object.hasOwn(schedule, 'interval')) continue;
    const field = `scheduling.schedules.${id}.interval`;
    if (Object.hasOwn(schedule, 'timing')) configProblem(field, 'Conflicting schedule timing fields', 'Specify interval or timing', '15m');
    const duration = durationMilliseconds(schedule.interval);
    if (!duration) configProblem(field, 'Invalid duration', 'Use a positive interval with s, m, h or d', '15m');
    schedule.timing = { kind: 'interval', intervalSeconds: duration / millisecondsPerSecond };
    delete schedule.interval;
  }
}

function normalize(value: unknown, parts: string[], path: string, durations: Record<string, number>) {
  const object = record(value);
  if (!object) return;
  const [part, ...remaining] = parts;
  if (part) {
    for (const key of part === '*' ? Object.keys(object) : [part]) {
      normalize(Object.hasOwn(object, key) ? object[key] : undefined, remaining, path ? `${path}.${key}` : key, durations);
    }
    return;
  }
  for (const [internal, unit] of Object.entries(durations)) {
    const field = durationName(internal);
    if (!Object.hasOwn(object, field)) continue;
    if (Object.hasOwn(object, internal)) {
      configProblem(`${path}.${field}`, 'Conflicting duration fields', `Keep only ${field}`, '5m');
    }
    const duration = durationMilliseconds(object[field]);
    if (!duration) {
      configProblem(`${path}.${field}`, 'Invalid duration', 'Use a positive duration with ms, s, m, h or d', '5m');
    }
    object[internal] = duration / unit;
    delete object[field];
  }
}

/** Preserve existing internal duration units for consumers of the parsed config. */
export function normalizeConfigDurations(input: unknown) {
  const normalized = structuredClone(input);
  for (const [path, durations] of fields) normalize(normalized, path.replaceAll('[]', '.*').split('.'), '', durations);
  normalizeScheduleIntervals(normalized);
  return normalized;
}

/** Parse a positive, exactly representable duration for a YAML setting. */
export function durationMilliseconds(value: unknown) {
  if (typeof value !== 'string' || !/^(?:[1-9][0-9]*(?:ms|[smhd]))+$/.test(value)) return 0;
  let duration = 0;
  for (const [, count, unit] of value.matchAll(/([1-9][0-9]*)(ms|[smhd])/g)) {
    duration += Number(count) * units[unit as keyof typeof units];
  }
  return Number.isSafeInteger(duration) ? duration : 0;
}
