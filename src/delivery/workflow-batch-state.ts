import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { commitShaSchema as sha } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { deliveryExecution } from '../config/delivery-config.js';
import { throttleQueueLimit } from '../throttle/throttle-runtime.js';
import type { FactoryConfig } from '../config/config.js';
import { managementKey, readManagement, updateManagement, withWorkflowCandidate } from '../runtime/management-state.js';
import { batchCandidate } from './delivery-batch-candidate.js';

const ready = z.object({
  assignment: z.object({ run: z.string(), issue: z.int().positive(), requirements: z.string() }),
  candidate: z.object({ repository: z.string(), pr: z.int().positive(), head: sha }),
  approval: z.object({ base: sha, tested: sha }),
});
export type BatchReady = z.infer<typeof ready>;
const retained = z.object({ batch: batchCandidate, selected: ready.array() });
export type BatchPlan = z.infer<typeof retained>;

export function workflowBatchLimit(config: FactoryConfig) {
  if (config.delivery.freshness !== 'merge-result') return 1;
  return throttleQueueLimit(config, config.id, deliveryExecution(config.delivery).batchMax);
}

export function registerBatchReady(config: FactoryConfig, path: string, { assignment, candidate, approval }: BatchReady) {
  return withWorkflowCandidate(config, managementKey(path), assignment, candidate, database => {
    const slot = database.prepare('SELECT parent FROM workflow_queue_task WHERE run = ? AND finished = 0').get(assignment.run);
    if (!slot) throw new VerbRefusal('Batch delivery requires an active queue slot.');
    database.prepare(`INSERT INTO workflow_batch_ready (run, pr, head, base, tested) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (run) DO UPDATE SET pr = excluded.pr, head = excluded.head, base = excluded.base, tested = excluded.tested`)
      .run(assignment.run, candidate.pr, candidate.head, approval.base, approval.tested);
  });
}

export function batchReady(config: FactoryConfig, path: string, parent: string) {
  return readManagement(config, path, database => database.prepare(`
    SELECT a.run, a.issue, a.requirements, c.repository, c.pr, c.head, r.base, r.tested
    FROM workflow_batch_ready r JOIN workflow_queue_task q ON q.run = r.run
    JOIN workflow_assignment a ON a.run = r.run JOIN workflow_candidate c ON c.run = r.run
    LEFT JOIN workflow_delivery d ON d.run = c.run AND d.repository = c.repository AND d.pr = c.pr AND d.head = c.head
    WHERE q.parent = ? AND q.finished = 0 AND c.pr = r.pr AND c.head = r.head AND COALESCE(d.completed, 0) = 0
    ORDER BY r.rowid
  `).all(parent).map(({ run, issue, requirements, repository, pr, head, base, tested }) =>
    ready.parse({ assignment: { run, issue, requirements }, candidate: { repository, pr, head }, approval: { base, tested } }))) ?? [];
}

export function readBatchPlan(config: FactoryConfig, path: string, parent: string) {
  return readManagement(config, path, database => {
    const row = database.prepare('SELECT plan FROM workflow_batch_plan WHERE parent = ?').get(parent);
    return row ? retained.parse(JSON.parse(String(row.plan))) : null;
  });
}

export function saveBatchPlan(config: FactoryConfig, path: string, parent: string, plan: BatchPlan | null) {
  return updateManagement(config, managementKey(path), database => {
    if (plan) database.prepare('INSERT INTO workflow_batch_plan (parent, plan) VALUES (?, ?)').run(parent, JSON.stringify(plan));
    else database.prepare('DELETE FROM workflow_batch_plan WHERE parent = ?').run(parent);
  });
}

export function moveBatchPlan(database: DatabaseSync, parent: string, replacement: string, reassigned: ReadonlyMap<string, string>) {
  const row = database.prepare('SELECT plan FROM workflow_batch_plan WHERE parent = ?').get(parent);
  if (!row) return;
  const plan = retained.parse(JSON.parse(String(row.plan)));
  for (const { assignment } of plan.selected) {
    assignment.run = reassigned.get(assignment.run) ?? assignment.run;
  }
  database.prepare('UPDATE workflow_batch_plan SET parent = ?, plan = ? WHERE parent = ?')
    .run(replacement, JSON.stringify(plan), parent);
}
