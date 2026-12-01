import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { loadConfig } from '../config/config-file.js';
import { t3Environment } from '../config/t3-selectors.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { bindWorkflowCoordinator } from './workflow-coordinator-binding.js';
import { queueTaskKey } from './management-queue-scope.js';
import { assignmentRun, managementKey, managementStopped, recordedManagementRun, updateManagement } from './management-state.js';
import type { WorkflowAssignment, WorkflowThread } from './management-state-types.js';

const checkpoint = 'suspended-candidate-';

export function saveQueueCandidateOnStop(path: string, assignment: WorkflowAssignment) {
  const config = loadConfig(path);
  const key = managementKey(path);
  return updateManagement(config, key, database => {
    const parent = recordedManagementRun(database, key);
    const stopped = managementStopped(database);
    const suspended = checkpoint + assignment.issue;
    database.prepare(`
      UPDATE workflow_queue_task SET checkpoint = ?
      WHERE run = ? AND parent = ? AND finished = 0
        AND EXISTS (SELECT 1 FROM workflow_candidate WHERE run = ?)
        AND (? OR checkpoint = ?)
    `).run(stopped ? suspended : `resumed-candidate-${assignment.issue}`, assignment.run, parent, assignment.run, Number(stopped), suspended);
    return stopped;
  });
}

const savedCandidate = z.object({
  run: z.string(), issue: githubNumberSchema, requirements: z.string(),
  repository: z.string(), pr: githubNumberSchema, head: commitShaSchema, threadId: z.string(), environment: z.string(),
});

function suspendedCandidates(database: DatabaseSync, parent: string) {
  return savedCandidate.array().parse(database.prepare(`
    SELECT q.run, a.issue, a.requirements, c.repository, c.pr, c.head, w.thread AS threadId, w.environment
    FROM workflow_queue_task q
    JOIN workflow_assignment a ON a.run = q.run
    JOIN workflow_candidate c ON c.run = q.run
    JOIN workflow_implementer w ON w.run = q.run
    WHERE q.parent = ? AND q.finished = 0 AND q.checkpoint = ? || a.issue
    ORDER BY a.issue
  `).all(parent, checkpoint));
}

export function resumeQueueCandidates(path: string, parent: string, coordinator: Omit<WorkflowThread, 'environment'> & { environment?: string }) {
  const config = loadConfig(path);
  const key = managementKey(path);
  return updateManagement(config, key, database => {
    if (assignmentRun(database, key) !== parent) throw new VerbRefusal('Candidate resume requires the current management run.');
    const saved = suspendedCandidates(database, parent);
    if (saved.length) {
      const environment = t3Environment(config);
      if (!environment || coordinator.environment && coordinator.environment !== environment) throw new VerbRefusal('Coordinator receipt belongs to another environment.');
      bindWorkflowCoordinator(database, parent, { ...coordinator, environment, run: parent });
    }
    return saved.map(({ run, issue, requirements, repository, pr, head, threadId, environment }) => ({
      assignment: { run, issue, requirements }, candidate: { repository, pr, head }, worker: { threadId, environment },
    }));
  });
}

export function moveSuspendedCandidates(database: DatabaseSync, parent: string, replacement: string) {
  const saved = suspendedCandidates(database, parent);
  database.exec('PRAGMA defer_foreign_keys = ON');
  for (const { run, issue } of saved) {
    const replacementTask = queueTaskKey(replacement, issue);
    database.prepare('UPDATE workflow_assignment SET run = ? WHERE run = ?').run(replacementTask, run);
    database.prepare('UPDATE workflow_queue_task SET run = ?, parent = ? WHERE run = ?').run(replacementTask, replacement, run);
    database.prepare('UPDATE workflow_implementer SET run = ? WHERE run = ?').run(replacementTask, run);
    database.prepare('UPDATE workflow_candidate SET run = ? WHERE run = ?').run(replacementTask, run);
  }
}

export function requireSavedQueueCandidates(database: DatabaseSync, parent: string) {
  const saved = new Set(suspendedCandidates(database, parent).map(row => row.issue));
  const pending = database.prepare(`
    SELECT a.issue FROM workflow_assignment a
    LEFT JOIN workflow_queue_task q ON q.run = a.run
    WHERE (q.parent = ? AND q.finished = 0)
      OR (a.run = ? AND NOT EXISTS (SELECT 1 FROM workflow_delivery d WHERE d.run = a.run AND d.completed = 1))
    ORDER BY a.issue
  `).all(parent, parent).find(row => !saved.has(Number(row.issue)));
  if (pending) throw new VerbRefusal(`Issue #${pending.issue} has an unfinished checkpoint in management workflow ${parent}.`);
}
