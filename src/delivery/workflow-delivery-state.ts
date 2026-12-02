import { ciCarryoverSchema } from '../ci/clean-base-ci.js';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { managementKey, readManagement, updateManagement, withWorkflowCandidate, type WorkflowAssignment, type WorkflowCandidate, type WorkflowDecisionRevision } from '../runtime/management-state.js';

const deliveryIntent = z.object({
  base_ref: z.string().min(1), base: commitShaSchema, tested: commitShaSchema, completed: z.union([z.literal(0), z.literal(1)]),
  batch_candidate: commitShaSchema.nullable(), batch_run: z.url().nullable(), carryover: ciCarryoverSchema.optional(),
});
export type WorkflowDeliveryIntent = z.infer<typeof deliveryIntent>;

type Candidate = { assignment: WorkflowAssignment; candidate: WorkflowCandidate };
function identity({ assignment, candidate }: Candidate) {
  return [assignment.run, candidate.repository, candidate.pr, candidate.head] as const;
}

export function pendingWorkflowDelivery(config: FactoryConfig, path: string, candidate: Candidate) {
  return readManagement(config, path, database => {
    const row = database.prepare(`SELECT base_ref, base, tested, completed, batch_candidate, batch_run, ci_carryover FROM workflow_delivery
      WHERE run = ? AND repository = ? AND pr = ? AND head = ?`).get(...identity(candidate));
    if (!row) return null;
    const { ci_carryover, ...revision } = row;
    const carryover: unknown = ci_carryover ? JSON.parse(String(ci_carryover)) : undefined;
    return deliveryIntent.parse({ ...revision, ...(carryover === undefined ? {} : { carryover }) });
  });
}

export function rememberWorkflowDelivery(config: FactoryConfig, path: string, selected: Candidate, baseRef: string, revision: WorkflowDecisionRevision, batch?: { candidate: string; run: string }, carryover?: WorkflowDeliveryIntent['carryover']) {
  const plan = deliveryIntent.parse({ base_ref: baseRef, ...revision, completed: 0, batch_candidate: batch?.candidate ?? null, batch_run: batch?.run ?? null, ...(carryover === undefined ? {} : { carryover }) });
  return withWorkflowCandidate(config, managementKey(path), selected.assignment, selected.candidate, database => {
    const write = database.prepare(`
      INSERT INTO workflow_delivery (run, repository, pr, head, base_ref, base, tested, batch_candidate, batch_run, ci_carryover) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (run, repository, pr, head) DO UPDATE SET
        base_ref = excluded.base_ref, base = excluded.base, tested = excluded.tested,
        batch_candidate = excluded.batch_candidate, batch_run = excluded.batch_run, ci_carryover = excluded.ci_carryover WHERE completed = 0
    `).run(...identity(selected), plan.base_ref, plan.base, plan.tested, plan.batch_candidate, plan.batch_run, plan.carryover ? JSON.stringify(plan.carryover) : null);
    if (write.changes !== 1) throw new VerbRefusal('Delivery already has a completed receipt. Recheck the live PR.');
    return plan;
  });
}

export function finishWorkflowDelivery(config: FactoryConfig, path: string, selected: Candidate, plan: WorkflowDeliveryIntent) {
  return updateManagement(config, managementKey(path), database => {
    const write = database.prepare(`UPDATE workflow_delivery SET completed = 1
      WHERE run = ? AND repository = ? AND pr = ? AND head = ? AND base_ref = ? AND base = ? AND tested = ? AND batch_candidate IS ? AND batch_run IS ? AND ci_carryover IS ?`)
      .run(...identity(selected), plan.base_ref, plan.base, plan.tested, plan.batch_candidate, plan.batch_run, plan.carryover ? JSON.stringify(plan.carryover) : null);
    if (write.changes !== 1) throw new VerbRefusal('Verified delivery has no matching retained SQLite receipt.');
  });
}
