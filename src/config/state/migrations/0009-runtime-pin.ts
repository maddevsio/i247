export default `
    CREATE TABLE workflow_runtime_pin (
      operation TEXT PRIMARY KEY, source TEXT, sha TEXT
    );
  `;
