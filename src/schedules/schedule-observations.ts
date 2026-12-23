import { coreStore } from '../config/state/core-store.js';
import { persistedLimits, scheduleObservationSchema, type CoreState, type ScheduleObservation } from '../config/state/schema.js';
import { isDeepStrictEqual } from 'node:util';
import { desiredRevision } from '../config/state/config-adoption.js';
import { effectiveScheduleRevision } from './schedule-revision.js';
import { resolveBinding } from '../config/state/bindings.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { completedOnce, scheduleInventory } from './schedule-inventory.js';
import { scheduleHealth } from './schedule-health.js';
import { runnerPassSource, runningReceipts, schedulerLockState, schedulerWriter } from './schedule-ownership.js';
import type { ScheduleDeclaration } from '../config/schedule-config.js';
import { selectedConfigSource } from '../config/source.js';
import { observeScheduleLoop } from './schedule-loop-observation.js';
import { processInstance } from '../platform/process-instance.js';

/** Register an observed task/process; this cannot create, enable, restart or cancel it. */
export function bindScheduleObservation(config: FactoryConfig, actor: Actor, input: unknown, now = Date.now()) {
  authorize(config, actor, 'config.operational');
  const receipt = scheduleObservationSchema.parse(input);
  if (receipt.backend === 'orca') throw new VerbRefusal('Use schedule apply for verified local Orca automation receipts');
  const desired = config.scheduling?.schedules[receipt.scheduleId];
  if (!desired || desired.backend !== receipt.backend) throw new VerbRefusal('Schedule receipt must name a configured schedule and its backend');
  if (actor.role !== desired.owner) throw new VerbRefusal('Only the declared schedule owner may bind its observed receipt');
  const caller = resolveBinding(config, actor.role);
  if (caller.threadId !== actor.sessionId || caller.stateStatus !== 'available' || caller.mismatch) throw new VerbRefusal('Observe/register the current caller session before binding scheduler receipts; routing grants no authority');
  if (Date.parse(receipt.observedAt) > now) throw new VerbRefusal('Future scheduler observation refused; establish the actual observation clock');
  return saveObservation(config, receipt);
}

function verifyProcess(receipt: ScheduleObservation) {
  const pid = Number(receipt.schedulerId);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new VerbRefusal('i247 scheduler identity must be an actual positive process PID');
  if (receipt.availability !== 'observed' || !receipt.enabled) return;
  const actual = processInstance(pid);
  if (actual.state !== 'running' || actual.identity !== receipt.processInstance) throw new VerbRefusal('Scheduler process is absent, foreign or unavailable; preserve its binding and register an unavailable/disabled observation with actual process instance');
}

export function saveObservation(config: FactoryConfig, receipt: ScheduleObservation, requireUnstopped = false) {
  return coreStore(config).update((state, save) => {
    if (!state || state.lifecycle !== 'initialized') throw new VerbRefusal('Initialize or restore installation state before binding a scheduler receipt');
    if (requireUnstopped && state.stop?.active) throw new VerbRefusal('Portable schedule apply requires release of STOP before recording a scheduler receipt');
    if (receipt.installationId !== state.installation.id) throw new VerbRefusal('Foreign installation scheduler receipt refused');
    if (receipt.backend === 'i247') verifyProcess(receipt);
    const key = JSON.stringify([receipt.backend, receipt.scheduleId, receipt.schedulerId, ...(receipt.backend === 'i247' && receipt.processInstance ? [receipt.processInstance] : [])]);
    const previous = state.schedules?.[key];
    if (previous && Date.parse(previous.observedAt) > Date.parse(receipt.observedAt)) throw new VerbRefusal('Older scheduler observation refused; preserve the latest actual receipt');
    if (previous && isDeepStrictEqual(previous, receipt)) return { changed: false, receipt: previous };
    state.schedules = { ...state.schedules, [key]: receipt };
    save(state);
    return { changed: true, receipt };
  });
}

/** Status observes the selected core; absence/corruption remains unknown, never an empty healthy installation. */
export function scheduleStatus(config: FactoryConfig, now = Date.now(), planningBackend?: 't3' | 'orca') {
  let core: CoreState | null = null;
  let availability: 'observed' | 'unavailable' = 'observed';
  try { core = coreStore(config).read() ?? null; }
  catch { availability = 'unavailable'; }
  const inventory = currentInventory(config, core, availability, planningBackend);
  const builtin = core?.guards['schedule-loop'] || inventory.schedules.some(row => row.desired.backend === 'i247');
  const lock = (builtin || availability === 'unavailable') ? schedulerLockState(config) : 'free';
  const health = scheduleHealth(inventory, now, lock === 'held' ? schedulerWriter(core) : undefined);
  const observation = observeScheduleLoop(config, lock);
  const loop = { ...schedulerReadiness(config, core, health, lock), ...(observation && { observation }) };
  return { ...health, healthy: health.healthy && !loop.hint && !observation?.failure, desiredRevision: inventory.revision, loop,
    hint: 'Only actual backend readbacks establish scheduler state. No timer or process was created, enabled, restarted or cancelled.' };
}

function currentInventory(config: FactoryConfig, core: CoreState | null, availability: 'observed' | 'unavailable' = 'observed', planningBackend?: 't3' | 'orca') {
  const roles = new Set(Object.values(config.scheduling?.schedules ?? {}).flatMap(row => [row.owner, ...row.audience]));
  const bindings = Object.fromEntries([...roles].map(role => [role, resolveBinding(config, role)]));
  const current = core && { ...core, configuration: { ...core.configuration, desired: desiredRevision(config) } };
  return scheduleInventory(config, config.scheduling?.schedules ?? {}, {
    core: current, bindings, observations: Object.values(core?.schedules ?? {}), availability, planningBackend,
  });
}

type LoopReadiness = { state: 'inactive' | 'owned' | 'missing' | 'unknown'; hint?: string; command?: string };

function schedulerReadiness(config: FactoryConfig, core: CoreState | null, health: ReturnType<typeof scheduleHealth>,
  lock: ReturnType<typeof schedulerLockState>): LoopReadiness {
  const rows = health.schedules.filter(row => row.desired.backend === 'i247');
  const guard = lock === 'held' ? core?.guards['schedule-loop'] : undefined;
  if (!rows.length && !guard) return { state: 'inactive' };
  if (lock === 'unknown' || !health.available || maintenancePending(core))
    return { state: 'unknown', hint: 'i247 Scheduler unavailable · inspect local lock and installation state' };
  if (core?.stop?.active) return { state: 'inactive', hint: 'i247 Scheduler paused by STOP · inspect pending obligations before resuming' };
  if (core && guard) return runningCondition(rows, runningReceipts(core, guard));
  return rows.some(row => row.desired.enabled && row.expected !== 'completed') ? stoppedScheduler(config, rows) : { state: 'inactive' };
}

function runningCondition(rows: ReturnType<typeof scheduleHealth>['schedules'], observations: ScheduleObservation[]): LoopReadiness {
  const effective = new Map(rows.filter(row => row.desired.enabled).map(row => [row.id, row.expectedRevision]));
  if (observations.some(receipt => effective.get(receipt.scheduleId) !== receipt.acceptedRevision))
    return { state: 'owned', hint: 'i247 Scheduler is using old schedule settings · restart the scheduler if they persist after the next pass' };
  if (rows.some(row => row.status === 'overdue' || row.status === 'stale'))
    return { state: 'owned', hint: 'i247 Scheduler has overdue work · inspect the running loop and its last pass' };
  return { state: 'owned' };
}

function maintenancePending(core: CoreState | null) {
  return Boolean(core?.maintenance || core?.relocation || core?.restoration);
}

function stoppedScheduler(config: FactoryConfig, rows: ReturnType<typeof scheduleHealth>['schedules']) {
  const last = rows.flatMap(row => row.observations.flatMap(value => value.lastAttempt?.at ?? [])).sort().at(-1);
  const source = selectedConfigSource(config, 'invocation');
  const command = `i247 schedule loop${source ? ` --config '${source.replaceAll("'", "'\\''")}'` : ''}`;
  return { state: 'missing' as const, command, hint: `i247 Scheduler stopped${last ? ` · last run ${last}` : ''} · start with ${command}` };
}

/** STOP permits only an explicitly bound, current-process obligation; desired one-shots grant no exception. */
export function pendingScheduleObligation(config: FactoryConfig, core: CoreState | undefined, id: string, now: number) {
  if (!core || core.lifecycle !== 'initialized' || core.recovery.hold) return;
  const instance = processInstance(process.pid);
  if (instance.state !== 'running') return;
  const writer = { pid: process.pid, processInstance: instance.identity };
  const row = scheduleHealth(currentInventory(config, core), now, writer).schedules.find(row => row.id === id);
  if (!row?.mandatory || row.desired.timing.kind !== 'once') return;
  const receipt = row.observations.find(value => value.schedulerId === String(process.pid) && value.backend === 'i247'
    && value.processInstance === instance.identity);
  if (!receipt || !eligibleObligation(receipt, [row.expectedRevision, desiredRevision(config)])) return;
  if (!isDeepStrictEqual(receipt.timing, row.desired.timing) || !isDeepStrictEqual(receipt.contents, row.desired.contents)) return;
  // Overdue obligations still need discharge; other unknown/drifting facts never grant STOP authority.
  if (!['active', 'overdue', 'failed'].includes(row.status)) return;
  return receipt.obligationId;
}

function eligibleObligation(receipt: ScheduleObservation, revisions: string[]) {
  return receipt.availability === 'observed' && !receipt.completedAt && receipt.enabled === true
    && revisions.includes(receipt.acceptedRevision ?? '');
}

/** Durable completion survives disposable digest-cache loss and process/session replacement. */
export function runnerScheduleCompleted(core: CoreState | undefined, id: string, settings: ScheduleDeclaration) {
  if (!core || settings.timing.kind !== 'once') return false;
  return Object.values(core.schedules ?? {}).some(receipt => receipt.installationId === core.installation.id
    && receipt.backend === 'i247' && receipt.scheduleId === id && isDeepStrictEqual(receipt.timing, settings.timing)
    && (completedOnce(receipt, core) || Boolean(receipt.completedAt && receipt.lastAttempt?.result === 'success')));
}

function runnerRecipients(config: FactoryConfig, roles: string[]) {
  return Object.fromEntries(roles.flatMap(role => {
    const session = resolveBinding(config, role).session;
    return session ? [[role, session.sessionId]] : [];
  }));
}

/** Called by the actual foreground runner after its pass, never inferred from a desired declaration. */
export function recordRunnerObservation(config: FactoryConfig, id: string, settings: Extract<ScheduleDeclaration, { backend: 'i247' }>,
  execution: { now: number; enabled: boolean; nextRunAt: string | null; lastAttempt?: ScheduleObservation['lastAttempt']; invocation?: ScheduleObservation['invocation']; completedAt?: string }) {
  const actual = processInstance(process.pid);
  if (actual.state !== 'running') throw new VerbRefusal('Current scheduler instance unavailable; no running receipt inferred');
  const ownerSession = resolveBinding(config, settings.owner).session?.sessionId ?? null;
  return coreStore(config).update((state, save) => {
    if (!state || state.lifecycle !== 'initialized') return;
    const key = JSON.stringify(['i247', id, String(process.pid), actual.identity]), previous = state.schedules?.[key];
    const sameTiming = previous && isDeepStrictEqual(previous.timing, settings.timing);
    const lastAttempt = execution.lastAttempt ?? (sameTiming ? previous.lastAttempt : undefined)
      ?? previousAttempt(state, id, settings, execution.now);
    const receipt: ScheduleObservation = {
      installationId: state.installation.id, scheduleId: id, backend: 'i247', schedulerId: String(process.pid),
      processInstance: actual.identity,
      observedAt: new Date(execution.now).toISOString(), source: runnerPassSource, availability: 'observed',
      enabled: execution.enabled, nextRunAt: execution.nextRunAt, ownerSession,
      recipients: runnerRecipients(config, settings.audience), acceptedRevision: effectiveScheduleRevision(config, settings), timing: settings.timing, contents: settings.contents,
      lastAttempt, invocation: execution.invocation,
      completedAt: execution.completedAt ?? (sameTiming ? previous.completedAt : undefined), obligationId: previous?.obligationId,
    };
    const receipts = state.schedules ?? {};
    if (!previous && Object.keys(receipts).length >= persistedLimits.scheduleReceiptLimit) recycleRunnerHistory(state, receipt);
    state.schedules = { ...receipts, [key]: scheduleObservationSchema.parse(receipt) };
    save(state);
  });
}

function previousAttempt(state: CoreState, id: string, settings: ScheduleDeclaration, now: number) {
  return Object.values(state.schedules ?? {}).filter(receipt => receipt.installationId === state.installation.id
    && receipt.backend === 'i247' && receipt.scheduleId === id && isDeepStrictEqual(receipt.timing, settings.timing))
    .map(receipt => receipt.lastAttempt).filter(attempt => attempt && Date.parse(attempt.at) <= now)
    .sort((a, b) => Date.parse(b!.at) - Date.parse(a!.at))[0];
}

function recycleRunnerHistory(state: CoreState, current: ScheduleObservation) {
  // Keep explicit bindings and one-shot completion evidence when a new process needs a receipt slot.
  const retired = Object.entries(state.schedules!).filter(([, receipt]) => receipt.installationId === current.installationId
    && receipt.backend === 'i247' && receipt.source.startsWith('Actual foreground i247 schedule')
    && !receipt.obligationId && !receipt.completedAt
    && (receipt.schedulerId !== current.schedulerId || receipt.processInstance !== current.processInstance))
    .sort(([, a], [, b]) => Date.parse(a.observedAt) - Date.parse(b.observedAt))[0];
  if (retired) delete state.schedules![retired[0]];
}
