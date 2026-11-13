import { commandWaiting } from './command-progress.js';
import { storedCommand } from './command-storage.js';
import { VerbRefusal } from './verb-refusal.js';
import { createHash } from 'node:crypto';
import type { Actor } from '../config/authorization.js';
import type { BodyState } from '../github/github-body.js';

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
  if (unfinished) {
    const command = storedCommand(state!, unfinished);
    commandWaiting({ what: `unfinished receipt ${unfinished.id} ${command.verb}`, owner: `${command.role}/${command.sessionId}`, ageMs: Math.max(0, Date.now() - Date.parse(command.startedAt)) });
    const stale = Date.now() - Date.parse(command.startedAt) >= 30 * 60 * 1000;
    throw new VerbRefusal(`wait for ${command.alias} ${command.verb} ${unfinished.id} to finish since ${command.startedAt.slice(11, 16)}${stale ? `; stale: ${command.recovery}` : ''}`);
  }
}
