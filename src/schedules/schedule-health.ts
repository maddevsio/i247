import { millisecondsPerSecond } from '../model/time-units.js';
import type { ScheduleInventory, ScheduleObservation } from './schedule-inventory.js';
import type { CoreState } from '../config/state/schema.js';
import { runnerPassSource } from './schedule-ownership.js';
import { scheduleHealthLine } from '../locales/locale-catalog.js';

type Row = ScheduleInventory['schedules'][number];
type Health = 'active' | 'disabled' | 'stopped' | 'completed' | 'unknown' | 'missing' | 'stale' | 'unavailable'
  | 'overdue' | 'failed' | 'duplicate' | 'obsolete-recipient' | 'pending';
type Finding = { status: Health; action: boolean; reason: string; current?: ScheduleObservation };
const finding = (status: Health, action: boolean, reason: string): Finding => ({ status, action, reason });

type Writer = Pick<CoreState['guards'][string], 'pid' | 'processInstance'>;

function external(row: Row) { return row.desired.backend !== 'i247'; }

/** Classify independent timer observations and the current built-in writer's outcomes. */
export function scheduleHealth(inventory: ScheduleInventory, now: number, writer?: Writer) {
  const schedules = inventory.schedules.map(row => ({ ...row,
    ...(external(row) ? classify(inventory, row, now) : builtinHealth(row, now, writer)) }));
  const actionable = schedules.filter(row => row.action).length;
  return { project: inventory.project, installationId: inventory.installationId, audience: inventory.audience, available: inventory.available, schedules,
    healthy: inventory.available && schedules.every(row => ['active', 'disabled', 'stopped', 'completed'].includes(row.status)),
    actNow: actionable > 0, actionable,
    unknown: schedules.filter(row => external(row) && ['unknown', 'missing', 'stale', 'unavailable'].includes(row.status)).length };
}

function latestReceipt(row: Row, writer?: Writer) {
  return row.observations.filter(value => writer === undefined
    || value.schedulerId === String(writer.pid) && value.processInstance === writer.processInstance)
    .toSorted((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
}

function builtinHealth(row: Row, now: number, writer?: Writer): Finding {
  const current = writer && latestReceipt(row, writer);
  if (current?.enabled && row.expected === 'disabled') return finding('pending', false, 'Loop still has this schedule enabled');
  if (row.expected !== 'enabled') return finding(row.expected, false, 'Schedule is not expected to run');
  const invalid = current?.enabled === true && observationHealth(row, current, now);
  if (invalid) return { ...invalid, action: false };
  const outcome = builtinOutcome(row, current, now);
  return current?.enabled === true ? { ...outcome, current } : outcome;
}

function builtinOutcome(row: Row, current: ScheduleObservation | undefined, now: number): Finding {
  const routing = obligationRouting(row, current);
  if (routing) return { ...routing, action: false };
  const failure = failedAttempt(current ?? latestReceipt(row));
  if (failure) return failure;
  if (current?.enabled !== true) return finding('unknown', false, 'Waiting for an observation from the current scheduler');
  if (current.source === runnerPassSource && current.acceptedRevision !== row.expectedRevision)
    return finding('pending', false, 'Loop is using different effective schedule settings');
  return currentRunHealth(row, current, now);
}

function obligationRouting(row: Row, observed?: ScheduleObservation) {
  if (observed?.obligationId) return bindingHealth(row, observed, true);
}

function failedAttempt(observed?: ScheduleObservation) {
  if (observed?.lastAttempt?.result !== 'failed') return;
  return finding('failed', true, observed.nextRunAt ? `Execution or delivery failed · next due ${observed.nextRunAt}`
    : 'Execution or delivery failed · inspect the last attempt');
}

function currentRunHealth(row: Row, current: ScheduleObservation, now: number): Finding {
  const next = nextRunHealth(row, current, now);
  return next.status === 'active' ? finding('active', false, 'Current scheduler observed; next run is within the configured grace')
    : { ...next, action: false };
}

function classify(inventory: ScheduleInventory, row: Row, now: number): Finding {
  if (!inventory.available || row.expected === 'unknown' || !Number.isFinite(now)) return finding('unknown', false, 'Installation or backend observation unavailable; do not infer running state');
  const unresolved = row.observations.filter(value => value.enabled !== false || observationHealth(row, value, now));
  const active = unresolved.filter(value => value.enabled === true && !observationHealth(row, value, now));
  if (new Set(active.map(value => value.schedulerId)).size > 1) return finding('duplicate', true, 'Multiple actually active scheduler bindings; reconcile without creating another task');
  if (unresolved.length > 1) return finding('unknown', false, 'Historical backend state is unresolved; explicitly observe retirement before trusting its replacement');
  const observed = unresolved[0] ?? row.observations.toSorted((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
  if (!observed && row.desired.backend === 'ade' && row.expected === 'disabled') return finding('disabled', false, 'Intentionally disabled');
  if (!observed) return finding('missing', true, 'No actual scheduler receipt; observe the backend and bind explicitly');
  const invalid = observationHealth(row, observed, now);
  if (invalid) return invalid;
  if (row.expected !== 'enabled') return observed.enabled === false
    ? finding(row.expected, false, `Intentionally ${row.expected}; no enable or restart requested`)
    : finding('pending', true, `Expected ${row.expected}; backend has not confirmed disabled state`);
  const outcome = enabledHealth(inventory, row, observed, now);
  return observed.enabled === true ? { ...outcome, current: observed } : outcome;
}

function observationHealth(row: Row, observed: ScheduleObservation, now: number): Finding | undefined {
  if (observed.availability !== 'observed') return finding('unavailable', false, 'Backend observation failed; retain actual bindings and retry observation');
  const age = now - Date.parse(observed.observedAt);
  if (!Number.isFinite(age) || age < 0 || age > row.desired.observationMaxAgeSeconds * millisecondsPerSecond) return finding('stale', true, 'Observation is stale or its clock is unknown; reobserve before reconciliation');
  if (!observed.schedulerId.trim()) return finding('unknown', true, 'Actual scheduler identity is missing');
  for (const at of [observed.completedAt, observed.lastAttempt?.at]) {
    if (at !== undefined && (!Number.isFinite(Date.parse(at)) || Date.parse(at) > Date.parse(observed.observedAt))) {
      return finding('unknown', true, 'Execution timestamp is invalid or newer than its observation');
    }
  }
}

function enabledHealth(inventory: ScheduleInventory, row: Row, observed: ScheduleObservation, now: number): Finding {
  const confirmed = observed.acceptedRevision === row.expectedRevision
    || Boolean(inventory.revision && observed.acceptedRevision === inventory.revision);
  const routing = bindingHealth(row, observed, confirmed);
  if (routing) return routing;
  if (observed.lastAttempt?.result === 'failed') return finding('failed', true, 'Last execution or delivery failed; inspect the actual receipt');
  if (!confirmed || observed.enabled !== true) return finding('pending', true, 'Desired revision/enabled intent has not been confirmed by the backend');
  if (!matchesDeclaration(row, observed)) return finding('pending', true, 'Observed cadence or contents differ from desired; explicit backend update and readback required');
  return nextRunHealth(row, observed, now);
}

function bindingHealth(row: Row, observed: ScheduleObservation, confirmed: boolean) {
  const bindings = [row.owner, ...row.recipients];
  if (bindings.some(binding => !binding.threadId || !binding.stateAvailable)) return finding('unknown', true, 'Current owner/recipient session is unresolved; observe and register it before delivery');
  const obsoleteRecipient = row.recipients.some(binding => (confirmed || Object.hasOwn(observed.recipients, binding.role))
    && observed.recipients[binding.role] !== binding.threadId);
  if (bindings.some(binding => binding.mismatch || binding.stale)
    || observed.ownerSession !== row.owner.threadId || obsoleteRecipient) {
    return finding('obsolete-recipient', true, 'Observed owner or recipient differs from current pin/runtime binding; rebind explicitly');
  }
}

function matchesDeclaration(row: Row, observed: ScheduleObservation) {
  const actual = observed.timing;
  if (!actual) return false;
  const desired = row.desired.timing;
  if (actual.kind === 'interval') {
    if (desired.kind !== 'interval' || actual.intervalSeconds !== desired.intervalSeconds) return false;
  } else if (actual.kind === 'once') {
    if (desired.kind !== 'once' || Date.parse(actual.at) !== Date.parse(desired.at)) return false;
  } else if (desired.kind !== actual.kind || actual.expression !== desired.expression || actual.timezone !== desired.timezone) return false;
  return observed.contents?.kind === 'prompt' && observed.contents.prompt === row.procedure.modelInput;
}

function nextRunHealth(row: Row, observed: ScheduleObservation, now: number): Finding {
  if (observed.lastAttempt?.result === 'unknown') return finding('unknown', true, 'Last attempt outcome is unresolved; preserve its obligation');
  const next = observed.nextRunAt === null ? NaN : Date.parse(observed.nextRunAt);
  if (!Number.isFinite(next)) return finding('unknown', true, 'Next run is unknown; enabled intent does not establish a running scheduler');
  if (now > next + row.desired.graceSeconds * millisecondsPerSecond) return finding('overdue', true, 'Observed next run is overdue beyond the configured grace');
  return finding('active', false, 'Fresh backend observation matches desired revision, enabled intent and current recipients');
}

type HealthRow = ReturnType<typeof scheduleHealth>['schedules'][number];
type RenderedHealth = ReturnType<typeof scheduleHealth> & { loop?: { state: string; hint?: string } };

function sharedFinding(row: HealthRow, automatic: boolean) {
  return automatic
    ? JSON.stringify([row.effectiveBackend ?? row.desired.backend, row.status, row.reason]) : row.id;
}

/** Automatic prose lists matching observed findings once, without inferring another underlying cause. */
export function renderScheduleHealth(health: RenderedHealth, automatic = false) {
  const groups = new Map<string, { ids: string[]; row: HealthRow }>();
  for (const row of health.schedules.filter(external)) {
    const key = sharedFinding(row, automatic), group = groups.get(key);
    if (group) group.ids.push(row.id);
    else groups.set(key, { ids: [row.id], row });
  }
  const lines = [...groups.values()].map(({ ids, row }) =>
    scheduleHealthLine(ids.join(', '), row.effectiveBackend ?? row.desired.backend, row.status, renderedReason(row, automatic)));
  return [renderSchedulerBlock(health, automatic), ...lines].filter(Boolean).join('\n');
}

function renderedReason(row: HealthRow, automatic: boolean) {
  if (automatic) return row.reason.split('; ')[0];
  if (row.desired.backend === 'ade' && row.current) return `${row.reason} · timer ${row.current.schedulerId}`;
  return row.reason;
}

export function renderSchedulerBlock(health: RenderedHealth, automatic = false) {
  const rows = health.schedules.filter(row => !external(row));
  if (!health.loop || !rows.length && health.loop.state === 'inactive') return '';
  const enabled = rows.filter(row => row.desired.enabled && row.expected !== 'completed').length;
  const state = health.loop.state === 'owned' ? 'running' : 'idle';
  const summary = `i247 Scheduler ${state} · ${enabled} schedule${enabled === 1 ? '' : 's'} enabled`;
  const failures = rows.filter(row => row.status === 'failed').map(row => `${row.id} · ${row.reason}`);
  return [(!automatic && health.loop.hint) || summary, ...failures].join('\n');
}
