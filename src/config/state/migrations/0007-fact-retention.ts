export default `
    ALTER TABLE management_fact ADD COLUMN acknowledged_at INTEGER;
    CREATE TABLE management_fact_tombstone (
      run TEXT NOT NULL, audience TEXT NOT NULL, id TEXT NOT NULL,
      PRIMARY KEY (run, audience, id)
    ) WITHOUT ROWID;
    CREATE TRIGGER refuse_retired_management_fact BEFORE INSERT ON management_fact
      WHEN EXISTS (SELECT 1 FROM management_fact_tombstone
        WHERE run = NEW.run AND audience = NEW.audience AND id = NEW.id)
      BEGIN SELECT RAISE(ABORT, 'This acknowledged observation has expired. Its ID is retained.'); END;
  `;
