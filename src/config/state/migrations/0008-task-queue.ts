export default `
  CREATE TABLE workflow_queue_task (
    run TEXT PRIMARY KEY REFERENCES workflow_assignment(run),
    parent TEXT NOT NULL, checkpoint TEXT NOT NULL, finished INTEGER NOT NULL DEFAULT 0,
    UNIQUE(parent, checkpoint)
  );
`;
