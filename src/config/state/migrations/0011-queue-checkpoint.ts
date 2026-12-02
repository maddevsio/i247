export default `
    ALTER TABLE workflow_revision_decision ADD COLUMN origin_run TEXT;
    CREATE TABLE workflow_queue_checkpoint (
      run TEXT PRIMARY KEY REFERENCES workflow_assignment(run), progress TEXT NOT NULL
    );
  `;
