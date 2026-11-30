import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { managementKey, readManagement, updateManagement, withWorkflowCandidate, type WorkflowAssignment, type WorkflowCandidate, type WorkflowDecisionRevision } from '../runtime/management-state.js';

const deliveryIntent = z.object({
  base_ref: z.string().min(1), base: commitShaSchema, tested: commitShaSchema, completed: z.union([z.literal(0), z.literal(1)]),
});
export type WorkflowDeliveryIntent = z.infer<typeof deliveryIntent>;

type Candidate = { assignment: WorkflowAssignment; candidate: WorkflowCandidate };
function identity({ assignment, candidate }: Candidate) {
  return [assignment.run, candidate.repository, candidate.pr, candidate.head] as const;
}

export function pendingWorkflowDelivery(config: FactoryConfig, path: string, candidate: Candidate) {
  return readManagement(config, path, database => {
    const row = database.prepare(`SELECT base_ref, base, tested, completed FROM workflow_delivery
      WHERE run = ? AND repository = ? AND pr = ? AND head = ?`).get(...identity(candidate));
    return row ? deliveryIntent.parse(row) : null;
  });
}

export function rememberWorkflowDelivery(config: FactoryConfig, path: string, selected: Candidate, baseRef: string, revision: WorkflowDecisionRevision) {
  const plan = deliveryIntent.parse({ base_ref: baseRef, ...revision, completed: 0 });
  return withWorkflowCandidate(config, managementKey(path), selected.assignment, selected.candidate, database => {
    const write = database.prepare(`
      INSERT INTO workflow_delivery (run, repository, pr, head, base_ref, base, tested) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (run, repository, pr, head) DO UPDATE SET
        base_ref = excluded.base_ref, base = excluded.base, tested = excluded.tested WHERE completed = 0
    `).run(...identity(selected), plan.base_ref, plan.base, plan.tested);
    if (write.changes !== 1) throw new VerbRefusal('Delivery already has a completed receipt. Recheck the live PR.');
    return plan;
  });
}

export function finishWorkflowDelivery(config: FactoryConfig, path: string, selected: Candidate, plan: WorkflowDeliveryIntent) {
  return updateManagement(config, managementKey(path), database => {
    const write = database.prepare(`UPDATE workflow_delivery SET completed = 1
      WHERE run = ? AND repository = ? AND pr = ? AND head = ? AND base_ref = ? AND base = ? AND tested = ?`)
      .run(...identity(selected), plan.base_ref, plan.base, plan.tested);
    if (write.changes !== 1) throw new VerbRefusal('Verified delivery has no matching retained SQLite receipt.');
  });
}
