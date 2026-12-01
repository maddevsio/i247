export default `
    CREATE TABLE management_policy (
      revision INTEGER PRIMARY KEY, contract TEXT NOT NULL, above REAL, host_config TEXT NOT NULL
    );
  `;
