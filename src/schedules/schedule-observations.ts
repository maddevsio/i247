import { coreStore } from '../config/state/core-store.js';
import { scheduleObservationSchema, type CoreState, type ScheduleObservation } from '../config/state/state-schema.js';
import { isDeepStrictEqual } from 'node:util';
import { desiredRevision } from '../config/state/config-adoption.js';
import { resolveBinding } from '../config/state/bindings.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { completedOnce, scheduleInventory } from './schedule-inventory.js';
import { scheduleHealth } from './schedule-health.js';
import type { ScheduleDeclaration } from '../config/schedule-config.js';

/** Register an observed task/process; this cannot create, enable, restart or cancel it. */
export function bindScheduleObservation(config: FactoryConfig, actor: Actor, input: unknown, now = Date.now()) {
  authorize(config, actor, 'config.operational');
  const receipt = scheduleObservationSchema.parse(input);
  const desired = config.scheduling?.schedules[receipt.scheduleId];
  if (!desired || desired.backend !== receipt.backend) throw new VerbRefusal('Schedule receipt must name a configured schedule and its backend');
  const retirementOnly = ![desired.owner, config.topology.coordinator].includes(actor.role);
  if (retirementOnly && !config.roles[actor.role].permissions.includes('supervision.read')) throw new VerbRefusal('Only the schedule owner or configured coordinator may bind its observed receipt');
  const caller = resolveBinding(config, actor.role);
  if (caller.threadId !== actor.sessionId || caller.stateStatus !== 'available' || caller.mismatch) throw new VerbRefusal('Observe/register the current caller session before binding scheduler receipts; routing grants no authority');
  if (Date.parse(receipt.observedAt) > now) throw new VerbRefusal('Future scheduler observation refused; establish the actual observation clock');
  return saveObservation(config, receipt, retirementOnly);
}

function verifyProcess(receipt: ScheduleObservation) {
  const pid = Number(receipt.schedulerId);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new VerbRefusal('i247 scheduler identity must be an actual positive process PID');
  if (receipt.availability === 'observed' && receipt.enabled) {
    try { process.kill(pid, 0); }
    catch { throw new VerbRefusal('Scheduler process is absent or unavailable; preserve its binding and register an unavailable/disabled observation'); }
  }
}

function saveObservation(config: FactoryConfig, receipt: ScheduleObservation, retirementOnly: boolean) {
  return coreStore(config).update((state, save) => {
    if (!state || state.lifecycle !== 'initialized') throw new VerbRefusal('Initialize or restore installation state before binding a scheduler receipt');
    if (receipt.installationId !== state.installation.id) throw new VerbRefusal('Foreign installation scheduler receipt refused');
    if (receipt.backend === 'i247') verifyProcess(receipt);
    const key = JSON.stringify([receipt.backend, receipt.scheduleId, receipt.schedulerId]);
    const previous = state.schedules?.[key];
    if (retirementOnly) verifyRetirement(receipt, previous);
    if (previous && Date.parse(previous.observedAt) > Date.parse(receipt.observedAt)) throw new VerbRefusal('Older scheduler observation refused; preserve the latest actual receipt');
    if (previous && isDeepStrictEqual(previous, receipt)) return { changed: false, receipt: previous };
    state.schedules = { ...state.schedules, [key]: receipt };
    save(state);
    return { changed: true, receipt };
  });
}

/** Supervisory retirement changes only observed shutdown facts for an existing, verifiably absent process. */
function verifyRetirement(receipt: ScheduleObservation, previous: ScheduleObservation | undefined) {
  if (!previous || receipt.backend !== 'i247' || !isDeepStrictEqual(receipt, { ...previous,
    observedAt: receipt.observedAt, source: receipt.source, availability: 'observed', enabled: false, nextRunAt: null })) {
    throw new VerbRefusal('Supervisory retirement requires an existing i247 receipt with unchanged identity, bindings, contents and obligations; only disabled observed shutdown facts may change');
  }
  try { process.kill(Number(receipt.schedulerId), 0); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return; }
  throw new VerbRefusal('Supervisory retirement requires a verified absent process (ESRCH); live or unknown process state is refused');
}

/** Status observes the selected core; absence/corruption remains unknown, never an empty healthy installation. */
export function scheduleStatus(config: FactoryConfig, now = Date.now()) {
  let core: CoreState | null = null;
  let availability: 'observed' | 'unavailable' = 'observed';
  try { core = coreStore(config).read() ?? null; }
  catch { availability = 'unavailable'; }
  const roles = new Set(Object.values(config.scheduling?.schedules ?? {}).flatMap(row => [row.owner, ...row.audience]));
  const bindings = Object.fromEntries([...roles].map(role => [role, resolveBinding(config, role)]));
  const current = core && { ...core, configuration: { ...core.configuration, desired: desiredRevision(config) } };
  const inventory = scheduleInventory(config, config.scheduling?.schedules ?? {}, {
    core: current, bindings, observations: Object.values(core?.schedules ?? {}).map(observeProcess), availability,
  });
  return { ...scheduleHealth(inventory, now), desiredRevision: inventory.revision,
    hint: 'Only actual backend readbacks establish scheduler state. No timer or process was created, enabled, restarted or cancelled.' };
}


/** A PID probe can invalidate a running claim, but never refresh its cadence/consumption timestamp. */
function observeProcess(receipt: ScheduleObservation): ScheduleObservation {
  if (receipt.backend !== 'i247' || receipt.enabled !== true) return receipt;
  try { process.kill(Number(receipt.schedulerId), 0); return receipt; }
  catch { return { ...receipt, availability: 'unavailable', enabled: null }; }
}

/** STOP permits only an explicitly bound, current-process obligation; desired one-shots grant no exception. */
export function pendingScheduleObligation(config: FactoryConfig, core: CoreState | undefined, id: string, now: number) {
  if (!core || core.lifecycle !== 'initialized' || core.recovery.hold) return;
  const row = scheduleStatus(config, now).schedules.find(row => row.id === id);
  if (!row?.mandatory || row.desired.timing.kind !== 'once') return;
  const receipt = row.observations.find(value => value.schedulerId === String(process.pid) && value.backend === 'i247');
  if (!receipt || receipt.completedAt || receipt.enabled !== true || receipt.acceptedRevision !== desiredRevision(config)) return;
  if (!isDeepStrictEqual(receipt.timing, row.desired.timing) || !isDeepStrictEqual(receipt.contents, row.desired.contents)) return;
  // Overdue obligations still need discharge; other unknown/drifting facts never grant STOP authority.
  if (!['active', 'overdue', 'failed'].includes(row.status)) return;
  return receipt.obligationId;
}

/** Durable completion survives disposable digest-cache loss and process/session replacement. */
export function runnerScheduleCompleted(core: CoreState | undefined, id: string, settings: ScheduleDeclaration) {
  if (!core || settings.timing.kind !== 'once') return false;
  return Object.values(core.schedules ?? {}).some(receipt => receipt.installationId === core.installation.id
    && receipt.backend === 'i247' && receipt.scheduleId === id && isDeepStrictEqual(receipt.timing, settings.timing)
    && (completedOnce(receipt, core) || Boolean(receipt.completedAt && receipt.lastAttempt?.result === 'success')));
}

/** Called by the actual foreground runner after its pass, never inferred from a desired declaration. */
export function recordRunnerObservation(config: FactoryConfig, id: string, settings: Extract<ScheduleDeclaration, { backend: 'i247' }>,
  execution: { now: number; enabled: boolean; nextRunAt: string | null; lastAttempt?: ScheduleObservation['lastAttempt']; completedAt?: string }) {
  return coreStore(config).update((state, save) => {
    if (!state || state.lifecycle !== 'initialized') return;
    const key = JSON.stringify(['i247', id, String(process.pid)]), previous = state.schedules?.[key];
    const sameTiming = previous && isDeepStrictEqual(previous.timing, settings.timing);
    const receipt: ScheduleObservation = {
      installationId: state.installation.id, scheduleId: id, backend: 'i247', schedulerId: String(process.pid),
      observedAt: new Date(execution.now).toISOString(), source: 'Actual foreground i247 schedule pass', availability: 'observed',
      enabled: execution.enabled, nextRunAt: execution.nextRunAt, ownerSession: resolveBinding(config, settings.owner).threadId ?? null,
      recipients: Object.fromEntries(settings.audience.flatMap(role => {
        const thread = role === 'owner' ? 'owner' : resolveBinding(config, role).threadId;
        return thread ? [[role, thread]] : [];
      })), acceptedRevision: desiredRevision(config), timing: settings.timing, contents: settings.contents,
      lastAttempt: execution.lastAttempt ?? (sameTiming ? previous.lastAttempt : undefined),
      completedAt: execution.completedAt ?? (sameTiming ? previous.completedAt : undefined), obligationId: previous?.obligationId,
    };
    state.schedules = { ...state.schedules, [key]: scheduleObservationSchema.parse(receipt) };
    save(state);
  });
}
