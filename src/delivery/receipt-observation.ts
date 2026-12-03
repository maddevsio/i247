import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { deliveryStorageRevision } from '../config/state/workflow-migrations.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import type { WorkflowCandidate } from '../runtime/management-state-types.js';

export function completedCandidate(database: DatabaseSync, revision: number, run: string, candidate: WorkflowCandidate | null) {
  if (!candidate || revision < deliveryStorageRevision) return false;
  return Boolean(database.prepare(`
    SELECT 1 FROM workflow_delivery WHERE run = ? AND repository = ? AND pr = ? AND head = ? AND completed = 1
  `).get(run, candidate.repository, candidate.pr, candidate.head));
}

const receiptList = z.array(z.object({ pr: githubNumberSchema, sha: commitShaSchema }));

export function completedDeliveries(database: DatabaseSync, repository: string, issues: (number | undefined)[]) {
  return receiptList.parse(database.prepare(`
    SELECT DISTINCT d.pr, d.head AS sha FROM workflow_delivery d
    JOIN workflow_assignment a ON a.run = d.run
    WHERE d.repository = ? COLLATE NOCASE AND d.completed = 1
      AND a.issue IN (SELECT value FROM json_each(?))
  `).all(repository, JSON.stringify(issues)));
}
