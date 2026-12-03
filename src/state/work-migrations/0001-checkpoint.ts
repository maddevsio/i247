export default `
  CREATE TABLE installation (id TEXT PRIMARY KEY NOT NULL) STRICT;
  CREATE TABLE checkpoint (
    run TEXT PRIMARY KEY NOT NULL,
    receipt TEXT NOT NULL CHECK (json_valid(receipt))
  ) STRICT;
  PRAGMA user_version = 1;
`;
