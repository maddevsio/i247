import type { DatabaseSync } from 'node:sqlite';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { WorkflowThread } from './management-state.js';

export function bindWorkflowCoordinator(database: DatabaseSync, run: string, owner: WorkflowThread & { run: string }) {
  if (owner.run !== run) throw new VerbRefusal('Coordinator receipt no longer belongs to the current run.');
  database.prepare('INSERT OR IGNORE INTO workflow_coordinator (run, thread, environment) VALUES (?, ?, ?)').run(run, owner.threadId, owner.environment);
  const bound = database.prepare('SELECT thread, environment FROM workflow_coordinator WHERE run = ?').get(run);
  if (bound?.thread !== owner.threadId || bound.environment !== owner.environment) {
    throw new VerbRefusal('This workflow assignment belongs to another coordinator.');
  }
}
