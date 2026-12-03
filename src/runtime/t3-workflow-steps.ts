import { githubNumberSchema } from '../model/github-number.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { VerbRefusal } from '../model/verb-refusal.js';

function withJournal<T>(read: (database: import('node:sqlite').DatabaseSync) => T) {
  const home = process.env.T3CODE_HOME || join(homedir(), '.t3');
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(join(home, 'userdata', 'statev2.sqlite'), { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000; BEGIN');
      return read(db);
    } finally {
      db.close();
    }
  } catch (error) {
    throw new VerbRefusal('The local T3 workflow journal could not provide the requested receipts.', { cause: error });
  }
}

/** Read only named receipts using the host journal's (run_id, name) primary key. */
export function readT3WorkflowSteps(runId: string, names: readonly string[]) {
  return withJournal(db => {
    const run = db.prepare(`
      SELECT run_id AS runId, workflow, parent_run_id AS parentRunId, status, detail,
        engine_pruned_at IS NOT NULL AS retired
      FROM workflow_runs WHERE run_id = ?
    `).get(runId);
    if (names.length === 0) return { run, steps: [] };
    const step = db.prepare(`
      SELECT name, kind, status, thread_id AS threadId, environment_id AS environmentId, result_json
      FROM workflow_steps WHERE run_id = ? AND name = ?
    `);
    const steps = names.flatMap(name => {
      const row = step.get(runId, name);
      return row ? [{ name: row.name, kind: row.kind, status: row.status, threadId: row.threadId, environmentId: row.environmentId, result: JSON.parse(String(row.result_json)) as unknown }] : [];
    });
    return { run, steps };
  });
}

/** Check descendants in the same journal snapshot as their management run. */
export function readT3WorkflowTree(runId: string) {
  return withJournal(db => db.prepare(`
    WITH RECURSIVE tree(run_id) AS (
      SELECT run_id FROM workflow_runs WHERE run_id = ?
      UNION
      SELECT child.run_id FROM workflow_runs child JOIN tree ON child.parent_run_id = tree.run_id
    )
    SELECT run.run_id AS runId, run.workflow, run.parent_run_id AS parentRunId, run.status, run.detail
    FROM tree JOIN workflow_runs run ON run.run_id = tree.run_id
    ORDER BY run.run_id
  `).all(runId));
}

export function activeQueuedRecheck(parent: string, issue: number) {
  const prefix = `run-queued-recheck-${issue}-`;
  const starts = withJournal(db => db.prepare(`
    SELECT s.name FROM workflow_steps s JOIN workflow_runs r ON r.run_id = json_extract(s.result_json, '$')
    WHERE s.run_id = ? AND s.name GLOB ? AND s.kind = 'step' AND s.status = 'completed'
      AND r.parent_run_id = s.run_id AND r.workflow = 'i247-task-implementation'
      AND r.status IN ('running', 'waiting') AND r.engine_pruned_at IS NULL
    LIMIT 2
  `).all(parent, prefix + '[1-9]*/start'));
  if (starts.length > 1) throw new VerbRefusal('T3 reported more than one active recheck for the selected task.');
  if (starts.length === 1) return githubNumberSchema.parse(Number(String(starts[0].name).slice(prefix.length, -'/start'.length)));
}
