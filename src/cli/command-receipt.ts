import { isoHourMinute, millisecondsPerSecond, secondsPerMinute } from '../model/time-units.js';
import { storedCommand } from './command-storage.js';
import { AdmissionBusy } from '../model/verb-refusal.js';
import { createHash } from 'node:crypto';
import type { Actor } from '../config/authorization.js';
import type { BodyState } from '../publication/github-body.js';

const staleCommandMinutes = 30;
const staleCommandMs = staleCommandMinutes * secondsPerMinute * millisecondsPerSecond;

type Receipt = BodyState['requests'][number];

/** Shared receipt representation; callers persist the start before their external operation. */
export function commandReceipt(actor: Actor, details: { verb: string; issue: number; pr: number | null; head: string | null; alias: string; recovery: string }, request: unknown, now: string): Receipt {
  const digest = createHash('sha256').update(JSON.stringify({ actor, request })).digest('hex');
  return { id: `command-${digest}`, digest, publication: null,
    command: { ...details, role: actor.role, sessionId: actor.sessionId, startedAt: now, finishedAt: null, exit: null } };
}

/** Completion is recorded only after the operation has returned; uncertain outcomes stay unfinished. */
export function finishCommand(receipt: Receipt, now: string, exit: number) {
  receipt.command!.finishedAt = now;
  receipt.command!.exit = exit;
}

/** An unfinished command retains admission across canonical writes and publication confirmation. */
export function refuseUnfinishedCommand(state: BodyState | null, actor: Actor) {
  const unfinished = state?.requests.find(r => {
    if (!r.command || r.command.finishedAt !== null || r.publication?.status === 'superseded') return false;
    const command = storedCommand(state!, r);
    return command.role !== actor.role || command.sessionId !== actor.sessionId;
  });
  if (!unfinished) return;
  const command = storedCommand(state!, unfinished);
  const stale = Date.now() - Date.parse(command.startedAt) >= staleCommandMs;
  throw new AdmissionBusy(`wait for ${command.alias} ${command.verb} ${unfinished.id} to finish since ${isoHourMinute(command.startedAt)}${stale ? `; stale: ${command.recovery}` : ''}`);
}
