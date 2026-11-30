import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

interface RunFixture {
  run: { runId: string; workflow: string; parentRunId: string | null };
  steps: { name: string; kind: string; status: string; threadId: string | null; environmentId: string | null; result: unknown }[];
}

export function writeT3WorkflowJournal(home: string, fixtures: RunFixture[], longHistory: string) {
  const directory = join(home, 'userdata');
  mkdirSync(directory, { recursive: true });
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(join(directory, 'statev2.sqlite'));
  try {
    db.exec(`
      CREATE TABLE workflow_runs (run_id TEXT PRIMARY KEY, workflow TEXT, parent_run_id TEXT, status TEXT, detail TEXT);
      CREATE TABLE workflow_steps (run_id TEXT, name TEXT, kind TEXT, status TEXT, thread_id TEXT, environment_id TEXT,
        result_json TEXT, PRIMARY KEY (run_id, name));
    `);
    const addRun = db.prepare("INSERT INTO workflow_runs VALUES (?, ?, ?, 'running', NULL)");
    const addStep = db.prepare('INSERT INTO workflow_steps VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const { run, steps } of fixtures) {
      addRun.run(run.runId, run.workflow, run.parentRunId);
      for (const step of steps) {
        addStep.run(run.runId, step.name, step.kind, step.status, step.threadId, step.environmentId, JSON.stringify(step.result));
      }
    }
    db.prepare(`
      WITH RECURSIVE history(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM history WHERE n < 1500)
      INSERT INTO workflow_steps
      SELECT ?, 'unrelated-' || n, 'step', 'completed', NULL, NULL, json_object('noise', printf('%1024s', ' '))
      FROM history
    `).run(longHistory);
  } finally {
    db.close();
  }
}
