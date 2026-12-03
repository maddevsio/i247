import { createHash } from 'node:crypto';
import { replaceBodyState, type BodyState } from '../publication/github-body.js';
import { refreshRequirements } from '../publication/github-requirements.js';
import type { HistoryProtection } from '../publication/github-history.js';
import { defaultMetadataBudgetBytes } from '../github/body-budget.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Unassigned task metadata supports durable creation and state-only edit receipts. */
export function newTaskState(issue: string, body: string, now: string): BodyState {
  return { schemaVersion: 1, version: 1, issue, updatedAt: now,
    requirements: { algorithm: 'sha256', hash: createHash('sha256').update(body.trim()).digest('hex'), snapshot: body.trim() },
    assignment: null, binding: null, progress: null, decisionAssignments: [], decisions: [], requirementsHistory: [],
    legacy: { disposition: 'historical-provenance-only', references: [] }, requests: [] };
}

/** Preserve the configured publication headroom after the next requirements reconciliation. */
export function checkTaskBodyHeadroom(
  body: string, state: BodyState, budget = defaultMetadataBudgetBytes,
  sections?: string[], protection?: HistoryProtection,
) {
  const reconciled = structuredClone(state);
  refreshRequirements(reconciled, body, sections);
  const projected = replaceBodyState(body, reconciled, budget, undefined, protection);
  const bytes = Buffer.byteLength(projected);
  if (bytes > budget) {
    throw new VerbRefusal(`Reconciled task body needs ${bytes} bytes, above the ${budget}-byte publication budget. Shorten the visible requirements and retry.`);
  }
}
