export default `
    ALTER TABLE management_run ADD COLUMN exact_ci INTEGER NOT NULL DEFAULT 0 CHECK (exact_ci IN (0, 1));
    CREATE TABLE workflow_revision_decision (
      run TEXT NOT NULL, purpose TEXT NOT NULL, head TEXT NOT NULL, base TEXT NOT NULL, tested TEXT NOT NULL,
      thread TEXT NOT NULL, environment TEXT NOT NULL, verdict TEXT NOT NULL, notes TEXT NOT NULL, publication TEXT,
      PRIMARY KEY (run, purpose, head, base, tested)
    );
    INSERT INTO workflow_revision_decision (run, purpose, head, base, tested, thread, environment, verdict, notes, publication)
      SELECT run, purpose, head, '', '', thread, environment, verdict, notes, publication FROM workflow_decision;
    DELETE FROM workflow_decision;
    CREATE TRIGGER refuse_legacy_workflow_decision BEFORE INSERT ON workflow_decision
      BEGIN SELECT RAISE(ABORT, 'Workflow decisions require the current exact-CI policy'); END;
    CREATE TRIGGER refuse_legacy_workflow_assignment BEFORE INSERT ON workflow_assignment
      WHEN EXISTS (SELECT 1 FROM management_run WHERE run = NEW.run AND exact_ci = 0)
      BEGIN SELECT RAISE(ABORT, 'Workflow assignment requires the current exact-CI policy'); END;
    CREATE TABLE workflow_schema (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL);
  `;
