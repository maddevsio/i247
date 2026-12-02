export default `
  ALTER TABLE workflow_candidate ADD COLUMN previous_head TEXT;
  ALTER TABLE workflow_delivery ADD COLUMN ci_carryover TEXT;
`;
