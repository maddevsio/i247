import { coreStore } from '../config/state/core-store.js';
import { scheduleObservationSchema, type CoreState, type ScheduleObservation } from '../config/state/state-schema.js';
import { isDeepStrictEqual } from 'node:util';
import { desiredRevision } from '../config/state/config-adoption.js';
import { resolveBinding } from '../config/state/bindings.js';
import { authorize, type Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { scheduleInventory } from './schedule-inventory.js';
import { scheduleHealth } from './schedule-health.js';

/** Register an observed task/process; this cannot create, enable, restart or cancel it. */
export function bindScheduleObservation(config: FactoryConfig, actor: Actor, input: unknown, now = Date.now()) {
  authorize(config, actor, 'config.operational');
  const receipt = scheduleObservationSchema.parse(input);
  const desired = config.scheduling?.schedules[receipt.scheduleId];
  if (!desired || desired.backend !== receipt.backend) throw new VerbRefusal('Schedule receipt must name a configured schedule and its backend');
  if (![desired.owner, config.topology.coordinator].includes(actor.role)) throw new VerbRefusal('Only the schedule owner or configured coordinator may bind its observed receipt');
  const caller = resolveBinding(config, actor.role);
  if (caller.threadId !== actor.sessionId || caller.stateStatus !== 'available' || caller.mismatch) throw new VerbRefusal('Observe/register the current caller session before binding scheduler receipts; routing grants no authority');
  if (Date.parse(receipt.observedAt) > now) throw new VerbRefusal('Future scheduler observation refused; establish the actual observation clock');
  return saveObservation(config, receipt);
}

function verifyProcess(receipt: ScheduleObservation) {
  const pid = Number(receipt.schedulerId);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new VerbRefusal('i247 scheduler identity must be an actual positive process PID');
  if (receipt.availability === 'observed' && receipt.enabled) {
    try { process.kill(pid, 0); }
    catch { throw new VerbRefusal('Scheduler process is absent or unavailable; preserve its binding and register an unavailable/disabled observation'); }
  }
}

function saveObservation(config: FactoryConfig, receipt: ScheduleObservation) {
  return coreStore(config).update((state, save) => {
    if (!state || state.lifecycle !== 'initialized') throw new VerbRefusal('Initialize or restore installation state before binding a scheduler receipt');
    if (receipt.installationId !== state.installation.id) throw new VerbRefusal('Foreign installation scheduler receipt refused');
    if (receipt.backend === 'i247') verifyProcess(receipt);
    const key = JSON.stringify([receipt.backend, receipt.scheduleId, receipt.schedulerId]);
    const previous = state.schedules?.[key];
    if (previous && Date.parse(previous.observedAt) > Date.parse(receipt.observedAt)) throw new VerbRefusal('Older scheduler observation refused; preserve the latest actual receipt');
    if (previous && isDeepStrictEqual(previous, receipt)) return { changed: false, receipt: previous };
    state.schedules = { ...state.schedules, [key]: receipt };
    save(state);
    return { changed: true, receipt };
  });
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
