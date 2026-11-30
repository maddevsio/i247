import type { DatabaseSync } from 'node:sqlite';
import { VerbRefusal } from '../model/verb-refusal.js';

export interface WorkflowRuntimePin {
  source: string;
  sha: string;
}

export function reserveRuntimePin(database: DatabaseSync, operation: string, pin?: WorkflowRuntimePin) {
  if (database.prepare('SELECT 1 FROM management_run WHERE key = ?').get(operation)) return;
  const source = pin?.source ?? null, sha = pin?.sha ?? null;
  database.prepare('INSERT OR IGNORE INTO workflow_runtime_pin (operation, source, sha) VALUES (?, ?, ?)')
    .run(operation, source, sha);
  const saved = database.prepare('SELECT source, sha FROM workflow_runtime_pin WHERE operation = ?').get(operation)!;
  if (saved.source !== source || saved.sha !== sha) {
    throw new VerbRefusal('Unconfirmed workflow launch must be reconciled from its original verified runtime.');
  }
}

export function hasRuntimePin(database: DatabaseSync, run: string, pin: WorkflowRuntimePin) {
  return Boolean(database.prepare(`
      SELECT 1 FROM management_run m JOIN workflow_runtime_pin p ON p.operation = m.key
      WHERE m.run = ? AND m.exact_ci = 1 AND p.source = ? AND p.sha = ?
    `).get(run, pin.source, pin.sha));
}
