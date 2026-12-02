import { millisecondsPerSecond, millisecondsPerMinute, millisecondsPerHour, millisecondsPerDay } from '../model/time-units.js';
import { configProblem } from './diagnostics.js';

const units = { s: millisecondsPerSecond, m: millisecondsPerMinute, h: millisecondsPerHour, d: millisecondsPerDay };
const milliseconds = 1;
const minutes = units.m;
const hours = units.h;
const days = units.d;

const fields = [
  ['ci', { waitInitialMs: milliseconds, waitMaxMs: milliseconds, waitTimeoutMs: milliseconds, staleQueuedMinutes: minutes }],
  ['policy', { capacityReuseMs: milliseconds, capacityFreshMs: milliseconds, capacityHistoryMs: milliseconds }],
  ['tasks.stall', { afterHours: hours }],
  ['delivery.queue', { gitTimeoutMs: milliseconds, ciPollIntervalMs: milliseconds, ciWaitTimeoutMs: milliseconds }],
  ['githubReadiness', { progressLimitMs: milliseconds }],
  ['capacity.throttle.providers.*.windows.*', { windowMinutes: minutes }],
  ['verification.*', { timeoutMs: milliseconds }],
  ['sensors.*', { timeoutMs: milliseconds, waitingMinutes: minutes, windowDays: days, historyDays: days }],
  ['sensors.*.briefing', { timeoutMs: milliseconds }],
  ['sensors.*.threadObservation', { freshnessMs: milliseconds }],
] as const;

function durationName(internal: string) {
  return internal.replace(/(?:Ms|Minutes|Hours|Days)$/, '');
}

export function declarativeDurationPaths() {
  return fields.flatMap(([parent, durations]) => Object.keys(durations).map(internal => ({
    legacy: `${parent}.${internal}`, key: `${parent}.${durationName(internal)}`,
  })));
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

function normalize(value: unknown, parts: string[], path: string, durations: Record<string, number>) {
  const object = record(value);
  if (!object) return;
  const [part, ...remaining] = parts;
  if (part) {
    for (const key of part === '*' ? Object.keys(object) : [part]) {
      normalize(object[key], remaining, path ? `${path}.${key}` : key, durations);
    }
    return;
  }
  for (const [internal, unit] of Object.entries(durations)) {
    const field = durationName(internal);
    if (Object.hasOwn(object, internal)) {
      configProblem(`${path}.${internal}`, 'Unit-suffixed duration field', `Use ${field} with a duration suffix`, '5m');
    }
    if (!Object.hasOwn(object, field)) continue;
    const duration = durationMilliseconds(object[field]);
    if (!duration) {
      configProblem(`${path}.${field}`, 'Invalid duration', 'Use a positive duration with s, m, h or d', '5m');
    }
    object[internal] = duration / unit;
    delete object[field];
  }
}

/** Preserve existing internal duration units for consumers of the parsed config. */
export function normalizeWorkflowDurations(input: unknown) {
  const root = record(input);
  if (!root || !Object.hasOwn(record(root.workflow) ?? {}, 'management')) return input;
  if (Object.hasOwn(root, 'topology')) configProblem('topology', 'Declarative management provides the role routes', 'Remove topology', {});

  const normalized = structuredClone(input);
  for (const [path, durations] of fields) normalize(normalized, path.split('.'), '', durations);
  return normalized;
}

/** Parse a positive, exactly representable duration for a YAML setting. */
export function durationMilliseconds(value: unknown) {
  const match = typeof value === 'string' && /^([1-9][0-9]*)([smhd])$/.exec(value);
  const duration = match ? Number(match[1]) * units[match[2] as keyof typeof units] : 0;
  return Number.isSafeInteger(duration) ? duration : 0;
}
