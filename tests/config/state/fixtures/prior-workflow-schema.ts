import type { DatabaseSync } from 'node:sqlite';

/** Re-create the prior installation format, including the old head-only decision identity. */
export function selectPriorWorkflowSchema(database: DatabaseSync, version: 0 | 1) {
  database.exec(`
    DROP TABLE IF EXISTS management_policy;
    DROP TABLE management_fact;
    ALTER TABLE workflow_decision RENAME TO current_workflow_decision;
    CREATE TABLE workflow_decision (
      run TEXT NOT NULL, purpose TEXT NOT NULL, head TEXT NOT NULL, thread TEXT NOT NULL,
      environment TEXT NOT NULL, verdict TEXT NOT NULL, notes TEXT NOT NULL, publication TEXT,
      PRIMARY KEY (run, purpose, head)
    );
    INSERT INTO workflow_decision (run, purpose, head, thread, environment, verdict, notes, publication)
      SELECT run, purpose, head, thread, environment, verdict, notes, publication FROM current_workflow_decision;
    DROP TABLE current_workflow_decision;
    PRAGMA user_version = ${version};
  `);
}
