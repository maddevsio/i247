import type { DatabaseSync } from 'node:sqlite';
import { VerbRefusal } from '../../../model/verb-refusal.js';

const schemaV1 = `
  CREATE TABLE management_installation (
    id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT NOT NULL
  );
  CREATE TABLE management_run (
    key TEXT PRIMARY KEY, run TEXT NOT NULL, workflow TEXT NOT NULL
  );
  CREATE TABLE workflow_assignment (
    run TEXT PRIMARY KEY, issue INTEGER NOT NULL UNIQUE, requirements TEXT NOT NULL
  );
  CREATE TABLE workflow_coordinator (
    run TEXT PRIMARY KEY, thread TEXT NOT NULL, environment TEXT NOT NULL
  );
  CREATE TABLE workflow_implementer (
    run TEXT PRIMARY KEY, thread TEXT NOT NULL, environment TEXT NOT NULL
  );
  CREATE TABLE workflow_candidate (
    run TEXT PRIMARY KEY, repository TEXT NOT NULL, pr INTEGER NOT NULL, head TEXT NOT NULL
  );
  CREATE TABLE workflow_decision (
    run TEXT NOT NULL, purpose TEXT NOT NULL, head TEXT NOT NULL, thread TEXT NOT NULL,
    environment TEXT NOT NULL, verdict TEXT NOT NULL, notes TEXT NOT NULL, publication TEXT,
    PRIMARY KEY (run, purpose, head)
  );
  CREATE TABLE management_stop (
    id INTEGER PRIMARY KEY CHECK (id = 1), stopped INTEGER NOT NULL CHECK (stopped = 1)
  );
`;

function signature(database: DatabaseSync) {
  return database.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY name").all()
    .map(row => String(row.sql).replace(/\s+/g, ' ').trim()).join('\n');
}

export default function adoptInitialSchema(database: DatabaseSync) {
  const existing = signature(database);
  if (!existing) {
    database.exec(schemaV1);
    return;
  }
  const reference = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(':memory:');
  try {
    reference.exec(schemaV1);
    if (existing !== signature(reference)) throw new VerbRefusal('Unknown unversioned workflow SQLite schema; inspect the installation before updating.');
  } finally { reference.close(); }
}
