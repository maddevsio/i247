import { bindWorkflowCoordinator } from './workflow-coordinator-binding.js';
import type { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { queueCapacity, queueTaskKey } from './management-queue-scope.js';
import { assignmentRun, managementKey, readManagement, updateManagement, withWorkflowAssignment, type WorkflowAssignment, type WorkflowThread } from './management-state.js';

export function recordQueueAssignment(config: FactoryConfig, key: string, work: {
  parent: string; checkpoint: string; coordinator: WorkflowThread; issue: number;
}, revalidate: (active: ReadonlySet<number>) => { requirements: string; external: readonly number[] } | null) {
  return updateManagement(config, key, database => {
    const { parent, checkpoint, coordinator, issue } = work;
    const ceiling = queueCapacity(config);
    if (!ceiling || assignmentRun(database, key) !== parent) throw new VerbRefusal('Queue claim requires the current management run.');
    bindWorkflowCoordinator(database, parent, { ...coordinator, run: parent });
    const prior = queuedCheckpoint(database, parent, checkpoint);
    if (prior) return prior;
    if (database.prepare('SELECT 1 FROM workflow_assignment WHERE issue = ?').get(issue)) return null;
    const active = database.prepare(`
      SELECT a.issue FROM workflow_queue_task q JOIN workflow_assignment a ON a.run = q.run
      WHERE q.parent = ? AND q.finished = 0
    `).all(parent);
    const occupied = new Set(active.map(row => Number(row.issue)));
    if (occupied.size >= ceiling) return null;
    const current = revalidate(occupied);
    if (!current || current.external.includes(issue) || new Set([...current.external, ...occupied]).size >= ceiling) return null;
    const { requirements } = current;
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

export function finishQueueAssignment(config: FactoryConfig, key: string, assignment: WorkflowAssignment, delivered = false) {
  return withWorkflowAssignment(config, key, assignment, database => {
    database.prepare('UPDATE workflow_queue_task SET finished = 1 WHERE run = ?').run(assignment.run);
    return true;
  }, delivered);
}

export type SampledImplementer = WorkflowThread & { assignmentRun: string };

export function matchesActiveImplementer(database: DatabaseSync, key: string, parent: string, issue: number, sample: SampledImplementer) {
  return Boolean(database.prepare(`
    SELECT 1 FROM workflow_queue_task q JOIN workflow_assignment a ON a.run = q.run
    JOIN workflow_implementer w ON w.run = q.run
    JOIN management_run m ON m.run = q.parent AND m.key = ?
    WHERE NOT EXISTS (SELECT 1 FROM management_stop WHERE id = 1 AND stopped = 1)
      AND q.parent = ? AND q.finished = 0 AND a.issue = ?
      AND w.run = ? AND w.thread = ? AND w.environment = ?
  `).get(key, parent, issue, sample.assignmentRun, sample.threadId, sample.environment));
}

export function readActiveImplementer(config: FactoryConfig, path: string, parent: string, issue: number, sample: SampledImplementer) {
  const key = managementKey(path);
  return readManagement(config, path, database => matchesActiveImplementer(database, key, parent, issue, sample));
}
