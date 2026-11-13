import { readBodyState, refusePendingPublication } from './github-body.js';
import { VerbRefusal } from './verb-refusal.js';

/** Migration cannot advance or replace another actor's pending canonical work. */
export function requireMigrationBodyWritable(body: string, reference: string) {
  const state = readBodyState(body, reference);
  if (state && state.schemaVersion > 1) throw new VerbRefusal('metadata written by a newer factory; update the runtime');
  refusePendingPublication(state);
  const unfinished = state?.requests.find(receipt => receipt.command?.finishedAt === null && receipt.publication?.status !== 'superseded');
  if (unfinished) throw new VerbRefusal(`Migration blocked by unfinished command ${unfinished.id}; its owner must finish or reconcile it first`);
}
