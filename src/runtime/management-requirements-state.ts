import type { DatabaseSync } from 'node:sqlite';
import { VerbRefusal } from '../model/verb-refusal.js';

export function priorScopeHead(database: DatabaseSync, run: string, head: string) {
  return Boolean(database.prepare('SELECT 1 FROM workflow_scope_reconciliation WHERE run = ? AND prior_head = ?').get(run, head));
}

export function assertReconciledHead(database: DatabaseSync, run: string, head: string) {
  if (priorScopeHead(database, run, head)) throw new VerbRefusal('This head belongs to the earlier requirements. Submit a new head after reconciliation.');
}

export function recordReconciledRequirements(database: DatabaseSync, run: string, reviewed: string) {
  database.prepare(`
    INSERT INTO workflow_scope_reconciliation (run, requirements, prior_head)
    VALUES (?, ?, (SELECT head FROM workflow_candidate WHERE run = ?))
    ON CONFLICT(run) DO UPDATE SET requirements = excluded.requirements, prior_head = excluded.prior_head
  `).run(run, reviewed, run);
  database.prepare('UPDATE workflow_assignment SET requirements = ? WHERE run = ?').run(reviewed, run);
}
