export default `
  CREATE TABLE workflow_periodic_role (
    role TEXT PRIMARY KEY,
    due INTEGER NOT NULL,
    claim TEXT,
    report TEXT,
    report_to TEXT,
    delivery TEXT CHECK (delivery IN ('pending', 'sending', 'retry', 'delivered')),
    delivery_claim TEXT
  );
`;
