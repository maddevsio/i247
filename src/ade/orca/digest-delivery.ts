import type { FactoryConfig } from '../../config/config.js';
import { resolveBinding } from '../../config/state/bindings.js';
import { coreStore } from '../../config/state/core-store.js';
import { pendingScheduleObligation } from '../../schedules/schedule-observations.js';
import { orcaExecutable } from './executable.js';
import { observeOrcaChat, sendOrcaChat } from './messaging.js';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { scheduleStore, type ScheduleState } from '../../schedules/schedule-store.js';

type Context = { state: ScheduleState; dryRun: boolean; store: { save(state: ScheduleState): void } };
type Receipt = ScheduleState[string];

function cli() {
  const command = orcaExecutable(process.env);
  if (!command) throw new VerbRefusal('Orca CLI unavailable; register orca-ide and retry the schedule');
  return command;
}

type Target = { role: string; session: { sessionId: string } };

export function reconcileOrcaDigest(context: Context, id: string, targets: Target[]) {
  for (const [key, receipt] of Object.entries(context.state)) {
    if (!receipt.orca || !receipt.dispatchUnconfirmed) continue;
    const [schedule, role] = JSON.parse(key) as string[];
    if (schedule !== id) continue;
    const { requestId, sessionId: previous } = receipt.orca;
    if (context.dryRun) return false;
    if (!requestId) throw new VerbRefusal(`Schedule ${id}/${role}: Orca admission unknown without a request ID; reconcile the original chat before retrying`);
    const result = observeOrcaChat(cli(), {
      id: key, revision: key, role, requestId, recipient: { backend: 'orca', sessionId: previous },
      admission: 'unknown', turn: receipt.orca.turn,
    });
    const { turn } = result;
    receipt.orca.turn = turn;
    if (turn === 'succeeded' || turn === 'failed' || result.admission === 'refused') {
      receipt.dispatchUnconfirmed = false;
      receipt.failed = result.admission === 'refused';
    }
    try {
      if (receipt.dispatchUnconfirmed) return false;
      verifyReconciledBinding(id, role, previous, targets);
    } finally {
      context.store.save(context.state);
    }
  }
  return true;
}

function verifyReconciledBinding(id: string, role: string, sessionId: string, targets: Target[]) {
  const current = targets.find(target => target.role === role);
  if (current && current.session.sessionId !== sessionId) {
    throw new VerbRefusal(`Schedule ${id}/${role}: reconciled prior Orca session; verify the new binding before the next pass`);
  }
}

/** A current role can have an older receipt than another role that addressed the same chat. */
export function latestOrcaComparison(state: ScheduleState, key: string, sessionId?: string) {
  let latest = state[key];
  if (!sessionId) return latest;
  const [schedule, , , onceAt] = JSON.parse(key) as string[];
  for (const [candidate, receipt] of Object.entries(state)) {
    if ((receipt.orcaRecipient ?? receipt.orca?.sessionId) !== sessionId) continue;
    const [candidateSchedule, , , candidateOnceAt] = JSON.parse(candidate) as string[];
    if (schedule === candidateSchedule && onceAt === candidateOnceAt && (!latest || receipt.at > latest.at)) latest = receipt;
  }
  return latest;
}

export function sendOrcaDigest(context: Context, receipt: Receipt, sessionId: string, text: string) {
  const command = cli();
  receipt.dispatchUnconfirmed = true;
  receipt.orca = { firedAt: receipt.at, sessionId, turn: 'unknown' };
  context.store.save(context.state);
  const result = sendOrcaChat(command, sessionId, text);
  receipt.orca.requestId = result.requestId;
  receipt.orca.turn = result.admission === 'accepted' ? 'pending' : 'unknown';
  if (result.admission === 'refused') receipt.dispatchUnconfirmed = false;
  receipt.failed = result.admission !== 'accepted';
  context.store.save(context.state);
  if (receipt.failed) throw new VerbRefusal(`Orca digest admission ${result.admission}; inspect the original chat and request before retrying`);
}

export function observedOrcaDigests(root: string) {
  return Object.entries(scheduleStore(root).read()).flatMap(([key, receipt]) => {
    if (!receipt.orca) return [];
    const [schedule, role] = JSON.parse(key) as string[];
    return [{ schedule, role, at: new Date(receipt.orca.firedAt).toISOString(), ...receipt.orca }];
  });
}

export function verifyOrcaDispatch(config: FactoryConfig, id: string, role: string, sessionId: string, now: number) {
  const { session, mismatch } = resolveBinding(config, role);
  if (mismatch || session?.backend !== 'orca' || session.sessionId !== sessionId || session.surface !== 'chat') {
    throw new VerbRefusal(`Schedule ${id}: verify the current Orca chat binding for ${role}`);
  }
  const core = coreStore(config).read();
  if (core?.stop?.active && !pendingScheduleObligation(config, core, id, now)) {
    throw new VerbRefusal(`Schedule ${id}: Orca digest held by STOP`);
  }
}
