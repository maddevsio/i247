export default `
    CREATE TABLE management_fact (
      run TEXT NOT NULL, audience TEXT NOT NULL, id TEXT NOT NULL,
      observation TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
      PRIMARY KEY (run, audience, id)
    );
  `;
