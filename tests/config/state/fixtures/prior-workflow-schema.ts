import type { DatabaseSync } from 'node:sqlite';

export function selectWorkflowSchemaBeforeRuntimePins(path: string) {
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(path);
  try {
    database.exec(`
      DROP TABLE workflow_scope_reconciliation;
      DROP TABLE workflow_periodic_role;
      DROP TABLE workflow_batch_plan;
      DROP TABLE workflow_batch_ready;
      ALTER TABLE workflow_candidate DROP COLUMN previous_head;
      ALTER TABLE workflow_delivery DROP COLUMN ci_carryover;
      ALTER TABLE workflow_delivery DROP COLUMN batch_candidate;
      ALTER TABLE workflow_delivery DROP COLUMN batch_run;
      ALTER TABLE management_run DROP COLUMN launch_key;
      ALTER TABLE management_stop DROP COLUMN restart_key;
      DROP TABLE workflow_queue_checkpoint;
      ALTER TABLE workflow_revision_decision DROP COLUMN origin_run;
      DROP TABLE workflow_runtime_pin;
      UPDATE workflow_schema SET revision = 8;
    `);
  } finally { database.close(); }
}

/** Re-create the prior installation format, including its head-only decision identity. */
export function selectPriorWorkflowSchema(database: DatabaseSync, version: 0 | 1) {
  database.exec(`
    DROP TABLE IF EXISTS workflow_scope_reconciliation;
    DROP TABLE IF EXISTS workflow_periodic_role;
    DROP TABLE IF EXISTS workflow_runtime_pin;
    DROP TABLE IF EXISTS workflow_batch_plan;
    DROP TABLE IF EXISTS workflow_batch_ready;
    DROP TABLE IF EXISTS workflow_queue_checkpoint;
    DROP TABLE IF EXISTS workflow_queue_task;
    DROP TABLE IF EXISTS workflow_notification_route;
    DROP TABLE IF EXISTS workflow_notification;
    DROP TABLE IF EXISTS workflow_delivery;
    ALTER TABLE workflow_candidate DROP COLUMN previous_head;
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
