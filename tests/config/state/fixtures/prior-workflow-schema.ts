import type { DatabaseSync } from 'node:sqlite';

/** Re-create the prior installation format, including its head-only decision identity. */
export function selectPriorWorkflowSchema(database: DatabaseSync, version: 0 | 1) {
  database.exec(`
    DROP TABLE IF EXISTS workflow_runtime_pin;
    DROP TABLE IF EXISTS workflow_queue_task;
    DROP TABLE IF EXISTS workflow_notification_route;
    DROP TABLE IF EXISTS workflow_notification;
    DROP TABLE IF EXISTS workflow_delivery;
    DROP TABLE IF EXISTS management_policy;
    DROP TABLE IF EXISTS management_fact_tombstone;
    DROP TABLE management_fact;
    DROP TABLE workflow_schema;
    DROP TRIGGER refuse_legacy_workflow_decision;
    DROP TRIGGER refuse_legacy_workflow_assignment;
    ALTER TABLE management_run DROP COLUMN exact_ci;
    ALTER TABLE management_run DROP COLUMN launch_key;
    ALTER TABLE management_stop DROP COLUMN restart_key;
    INSERT INTO workflow_decision (run, purpose, head, thread, environment, verdict, notes, publication)
      SELECT run, purpose, head, thread, environment, verdict, notes, publication FROM workflow_revision_decision;
    DROP TABLE workflow_revision_decision;
    PRAGMA user_version = ${version};
  `);
}
