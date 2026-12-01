export default `
  ALTER TABLE workflow_delivery ADD COLUMN batch_candidate TEXT;
  ALTER TABLE workflow_delivery ADD COLUMN batch_run TEXT;
  CREATE TABLE workflow_batch_ready (
    run TEXT PRIMARY KEY REFERENCES workflow_queue_task(run), pr INTEGER NOT NULL, head TEXT NOT NULL,
    base TEXT NOT NULL, tested TEXT NOT NULL
  );
  CREATE TABLE workflow_batch_plan (
    parent TEXT PRIMARY KEY, plan TEXT NOT NULL
  );
`;
