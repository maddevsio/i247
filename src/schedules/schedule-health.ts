import { millisecondsPerSecond } from '../model/time-units.js';
import type { ScheduleInventory, ScheduleObservation } from './schedule-inventory.js';
import { scheduleHealthLine } from '../locales/renderer-copy.js';

type Row = ScheduleInventory['schedules'][number];
type Health = 'active' | 'disabled' | 'stopped' | 'completed' | 'unknown' | 'missing' | 'stale' | 'unavailable'
  | 'overdue' | 'failed' | 'duplicate' | 'obsolete-recipient' | 'pending';
type Finding = { status: Health; action: boolean; reason: string };
const finding = (status: Health, action: boolean, reason: string): Finding => ({ status, action, reason });

/** One classification for JSON, human briefs and the later built-in sensor; no timer effects. */
export function scheduleHealth(inventory: ScheduleInventory, now: number) {
  const schedules = inventory.schedules.map(row => ({ ...row, ...classify(inventory, row, now) }));
  return { project: inventory.project, installationId: inventory.installationId, audience: inventory.audience, available: inventory.available, schedules,
    healthy: inventory.available && schedules.every(row => ['active', 'disabled', 'stopped', 'completed'].includes(row.status)),
    actNow: schedules.some(row => row.action), actionable: schedules.filter(row => row.action).length,
    unknown: schedules.filter(row => ['unknown', 'missing', 'stale', 'unavailable'].includes(row.status)).length };
}

function classify(inventory: ScheduleInventory, row: Row, now: number): Finding {
  if (!inventory.available || row.expected === 'unknown' || !Number.isFinite(now)) return finding('unknown', false, 'Installation or backend observation unavailable; do not infer running state');
  const unresolved = row.observations.filter(value => value.enabled !== false || observationHealth(row, value, now));
  const active = unresolved.filter(value => value.enabled === true && !observationHealth(row, value, now));
  if (new Set(active.map(value => value.schedulerId)).size > 1) return finding('duplicate', true, 'Multiple actually active scheduler bindings; reconcile without creating another task');
  if (unresolved.length > 1) return finding('unknown', false, 'Historical backend state is unresolved; explicitly observe retirement before trusting its replacement');
  const observed = unresolved[0] ?? row.observations.toSorted((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0];
  if (!observed) return finding('missing', true, 'No actual scheduler receipt; observe the backend and bind explicitly');
  const invalid = observationHealth(row, observed, now);
  if (invalid) return invalid;
  if (row.expected !== 'enabled') return observed.enabled === false
    ? finding(row.expected, false, `Intentionally ${row.expected}; no enable or restart requested`)
    : finding('pending', true, `Expected ${row.expected}; backend has not confirmed disabled state`);
  return enabledHealth(inventory, row, observed, now);
}

function observationHealth(row: Row, observed: ScheduleObservation, now: number): Finding | undefined {
  if (observed.availability !== 'observed') return finding('unavailable', false, 'Backend observation failed; retain actual bindings and retry observation');
  const age = now - Date.parse(observed.observedAt);
  // A confirmed inactive process has no next run; elapsed time alone cannot reactivate that binding.
  const retired = observed.backend === 'i247' && observed.enabled === false && observed.nextRunAt === null;
  if (!Number.isFinite(age) || age < 0 || !retired && age > row.desired.observationMaxAgeSeconds * millisecondsPerSecond) return finding('stale', true, 'Observation is stale or its clock is unknown; reobserve before reconciliation');
  if (!observed.schedulerId.trim()) return finding('unknown', true, 'Actual scheduler identity is missing');
  for (const at of [observed.completedAt, observed.lastAttempt?.at]) {
    if (at !== undefined && (!Number.isFinite(Date.parse(at)) || Date.parse(at) > Date.parse(observed.observedAt))) {
      return finding('unknown', true, 'Execution timestamp is invalid or newer than its observation');
    }
  }
}

function enabledHealth(inventory: ScheduleInventory, row: Row, observed: ScheduleObservation, now: number): Finding {
  const bindings = [row.owner, ...row.recipients];
  if (bindings.some(binding => binding.route === 'session' && (!binding.threadId || !binding.stateAvailable))) return finding('unknown', true, 'Current owner/recipient session is unresolved; observe and register it before delivery');
  const confirmed = observed.acceptedRevision === row.expectedRevision
    || Boolean(inventory.revision && observed.acceptedRevision === inventory.revision);
  // A new desired recipient may be absent from a receipt for the previous revision.
  const obsoleteRecipient = row.recipients.some(binding => (confirmed || Object.hasOwn(observed.recipients, binding.role))
    && observed.recipients[binding.role] !== (binding.route === 'notification' ? 'owner' : binding.threadId));
  if (bindings.some(binding => binding.mismatch || binding.stale)
    || observed.ownerSession !== row.owner.threadId || obsoleteRecipient) {
    return finding('obsolete-recipient', true, 'Observed owner or recipient differs from current pin/runtime binding; rebind explicitly');
  }
  if (observed.lastAttempt?.result === 'failed') return finding('failed', true, 'Last execution or delivery failed; inspect the actual receipt');
  if (!confirmed || observed.enabled !== true) return finding('pending', true, 'Desired revision/enabled intent has not been confirmed by the backend');
  if (!matchesDeclaration(row, observed)) return finding('pending', true, 'Observed cadence or contents differ from desired; explicit backend update and readback required');
  return nextRunHealth(row, observed, now);
}

function matchesDeclaration(row: Row, observed: ScheduleObservation) {
  const actual = observed.timing;
  if (!actual) return false;
  const desired = row.desired.timing;
  if (actual.kind === 'interval') {
    if (desired.kind !== 'interval' || actual.intervalSeconds !== desired.intervalSeconds) return false;
  } else if (desired.kind !== 'once' || Date.parse(actual.at) !== Date.parse(desired.at)) return false;
  const contents = observed.contents;
  if (row.desired.backend === 't3') return contents?.kind === 'prompt' && contents.prompt === row.procedure.modelInput;
  const wanted = row.desired.contents;
  return contents?.kind === 'sensors' && contents.condition === wanted.condition
    && contents.sensors.length === wanted.sensors.length && contents.sensors.every((id, index) => id === wanted.sensors[index]);
}

function nextRunHealth(row: Row, observed: ScheduleObservation, now: number): Finding {
  if (observed.lastAttempt?.result === 'unknown') return finding('unknown', true, 'Last attempt outcome is unresolved; preserve its obligation');
  const next = observed.nextRunAt === null ? NaN : Date.parse(observed.nextRunAt);
  if (!Number.isFinite(next)) return finding('unknown', true, 'Next run is unknown; enabled intent does not establish a running scheduler');
  if (now > next + row.desired.graceSeconds * millisecondsPerSecond) return finding('overdue', true, 'Observed next run is overdue beyond the configured grace');
  return finding('active', false, 'Fresh backend observation matches desired revision, enabled intent and current recipients');
}

type HealthRow = ReturnType<typeof scheduleHealth>['schedules'][number];
type RenderedHealth = ReturnType<typeof scheduleHealth> & { loop?: { hint?: string } };

function sharedFinding(row: HealthRow, automatic: boolean) {
  return automatic
    ? JSON.stringify([row.desired.backend, row.status, row.reason]) : row.id;
}

/** Automatic prose lists matching observed findings once, without inferring another underlying cause. */
export function renderScheduleHealth(health: RenderedHealth, automatic = false) {
  const groups = new Map<string, { ids: string[]; row: HealthRow }>();
  for (const row of health.schedules) {
    const key = sharedFinding(row, automatic), group = groups.get(key);
    if (group) group.ids.push(row.id);
    else groups.set(key, { ids: [row.id], row });
  }
  const lines = [...groups.values()].map(({ ids, row }) =>
    scheduleHealthLine(ids.join(', '), row.desired.backend, row.status, automatic ? row.reason.split('; ')[0] : row.reason));
  if (health.loop?.hint) lines.unshift(health.loop.hint);
  return lines.join('\n');
}
