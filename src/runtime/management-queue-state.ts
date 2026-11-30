import { bindWorkflowCoordinator } from './workflow-coordinator-binding.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { queueCapacity, queueTaskKey } from './management-queue-scope.js';
import { assignmentRun, updateManagement, withWorkflowAssignment, type WorkflowAssignment, type WorkflowThread } from './management-state.js';

export function recordQueueAssignment(config: FactoryConfig, key: string, work: {
  parent: string; checkpoint: string; coordinator: WorkflowThread; issue: number; requirements: string; external: readonly number[];
}) {
  return updateManagement(config, key, database => {
    const { parent, checkpoint, coordinator, issue, requirements, external } = work;
    const ceiling = queueCapacity(config);
    if (!ceiling || assignmentRun(database, key) !== parent) throw new VerbRefusal('Queue claim requires the current exclusive management run.');
    bindWorkflowCoordinator(database, parent, { ...coordinator, run: parent });
    const prior = queuedCheckpoint(database, parent, checkpoint);
    if (prior) return prior;
    if (database.prepare('SELECT 1 FROM workflow_assignment WHERE issue = ?').get(issue)) return null;
    const active = database.prepare(`
      SELECT a.issue FROM workflow_queue_task q JOIN workflow_assignment a ON a.run = q.run
      WHERE q.parent = ? AND q.finished = 0
    `).all(parent);
    if (new Set([...external, ...active.map(row => Number(row.issue))]).size >= ceiling) return null;
    const run = queueTaskKey(parent, issue);
    database.prepare('INSERT INTO workflow_assignment (run, issue, requirements) VALUES (?, ?, ?)').run(run, issue, requirements);
    database.prepare('INSERT INTO workflow_queue_task (run, parent, checkpoint) VALUES (?, ?, ?)').run(run, parent, checkpoint);
    return { run, issue, requirements };
  });
}

export function queuedCheckpoint(database: DatabaseSync, parent: string, checkpoint: string) {
  const row = database.prepare(`
    SELECT a.run, a.issue, a.requirements FROM workflow_queue_task q
    JOIN workflow_assignment a ON a.run = q.run WHERE q.parent = ? AND q.checkpoint = ?
  `).get(parent, checkpoint);
  return row ? { run: String(row.run), issue: Number(row.issue), requirements: String(row.requirements) } : null;
}

export function finishQueueAssignment(config: FactoryConfig, key: string, assignment: WorkflowAssignment) {
  return withWorkflowAssignment(config, key, assignment, database => {
    database.prepare('UPDATE workflow_queue_task SET finished = 1 WHERE run = ?').run(assignment.run);
    return true;
  });
}
