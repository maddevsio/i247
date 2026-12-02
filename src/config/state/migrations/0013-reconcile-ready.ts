export default `
  CREATE TABLE workflow_scope_reconciliation (
    run TEXT PRIMARY KEY REFERENCES workflow_assignment(run),
    requirements TEXT NOT NULL,
    prior_head TEXT
  );
`;
