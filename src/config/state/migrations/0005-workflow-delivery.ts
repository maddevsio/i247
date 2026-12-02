export default `
    CREATE TABLE workflow_delivery (
      run TEXT NOT NULL, repository TEXT NOT NULL, pr INTEGER NOT NULL, head TEXT NOT NULL,
      base_ref TEXT NOT NULL, base TEXT NOT NULL, tested TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (run, repository, pr, head)
    );
  `;
