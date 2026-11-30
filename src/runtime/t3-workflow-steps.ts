import { homedir } from 'node:os';
import { join } from 'node:path';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Read only named receipts using the host journal's (run_id, name) primary key. */
export function readT3WorkflowSteps(runId: string, names: readonly string[]) {
  const home = process.env.T3CODE_HOME || join(homedir(), '.t3');
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(join(home, 'userdata', 'statev2.sqlite'), { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000; BEGIN');
      const run = db.prepare(`
        SELECT run_id AS runId, workflow, parent_run_id AS parentRunId, status, detail
        FROM workflow_runs WHERE run_id = ?
      `).get(runId);
      if (names.length === 0) return { run, steps: [] };
      const step = db.prepare(`
        SELECT name, kind, status, thread_id AS threadId, environment_id AS environmentId, result_json
        FROM workflow_steps WHERE run_id = ? AND name = ?
      `);
      const steps = names.flatMap(name => {
        const row = step.get(runId, name);
        return row ? [{ ...row, result: JSON.parse(String(row.result_json)) as unknown }] : [];
      });
      return { run, steps };
    } finally {
      db.close();
    }
  } catch (error) {
    throw new VerbRefusal('The local T3 workflow journal could not provide the requested receipts.', { cause: error });
  }
}
