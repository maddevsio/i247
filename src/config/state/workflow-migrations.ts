import type { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { FactoryConfig } from '../config.js';
import { safePath, stateLocation } from './state-path.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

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

function adoptInitialSchema(database: DatabaseSync) {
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

const schemaV2 = `
    CREATE TABLE management_fact (
      run TEXT NOT NULL, audience TEXT NOT NULL, id TEXT NOT NULL,
      observation TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK (acknowledged IN (0, 1)),
      PRIMARY KEY (run, audience, id)
    );
  `;

const schemaV3 = `
    ALTER TABLE workflow_decision RENAME TO prior_workflow_decision;
    CREATE TABLE workflow_decision (
      run TEXT NOT NULL, purpose TEXT NOT NULL, head TEXT NOT NULL, base TEXT NOT NULL, tested TEXT NOT NULL,
      thread TEXT NOT NULL, environment TEXT NOT NULL, verdict TEXT NOT NULL, notes TEXT NOT NULL, publication TEXT,
      PRIMARY KEY (run, purpose, head, base, tested)
    );
    INSERT INTO workflow_decision (run, purpose, head, base, tested, thread, environment, verdict, notes, publication)
      SELECT run, purpose, head, '', '', thread, environment, verdict, notes, publication FROM prior_workflow_decision;
    DROP TABLE prior_workflow_decision;
  `;

const schemaV4 = `
    CREATE TABLE management_policy (
      revision INTEGER PRIMARY KEY, contract TEXT NOT NULL, above REAL
    );
  `;

const migrations = [adoptInitialSchema, schemaV2, schemaV3, schemaV4];

function schemaVersion(database: DatabaseSync) {
  return Number(database.prepare('PRAGMA user_version').get()!.user_version);
}

export function requireWorkflowSchema(database: DatabaseSync) {
  const version = schemaVersion(database);
  if (version !== migrations.length) throw new VerbRefusal(`Unsupported workflow SQLite schema version ${version}; run i247 update with a compatible release.`);
}

export function workflowDatabasePath(config: FactoryConfig, writing = false) {
  return safePath(join(stateLocation(config, writing).directory, 'workflow.sqlite'));
}

export function requireWorkflowInstallation(database: DatabaseSync, key: string) {
  if (database.prepare('SELECT key FROM management_installation WHERE id = 1').get()?.key !== key) {
    throw new VerbRefusal('Selected configuration belongs to another workflow installation. Choose a dedicated state.directory.');
  }
}

type PriorWorkflowRun = { key: string; run: string; workflow: string };

function incompatibleRuns(database: DatabaseSync, key: string, version: number): PriorWorkflowRun[] {
  if (version >= migrations.length || !database.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'management_run'").get()) return [];
  requireWorkflowInstallation(database, key);
  return database.prepare('SELECT key, run, workflow FROM management_run ORDER BY key').all()
    .map(row => ({ key: String(row.key), run: String(row.run), workflow: String(row.workflow) }));
}

/** Observe recorded management and continuation runs before a schema-breaking upgrade. */
export function inspectWorkflowUpgrade(path: string, key: string): PriorWorkflowRun[] {
  if (!existsSync(path)) return [];
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(safePath(path), { readOnly: true });
  try { return incompatibleRuns(database, key, schemaVersion(database)); }
  finally { database.close(); }
}

/** Create or advance the installation using the migrations of the prepared release. */
export function migrateWorkflowDatabase(path: string, key: string, checkedTerminalRuns: readonly PriorWorkflowRun[] = []): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(safePath(path));
  try {
    database.exec('PRAGMA busy_timeout = 35000; BEGIN IMMEDIATE;');
    const version = schemaVersion(database);
    if (version < 0 || version > migrations.length) requireWorkflowSchema(database);
    if (!isDeepStrictEqual(incompatibleRuns(database, key, version), checkedTerminalRuns)) {
      throw new VerbRefusal('The recorded management run changed or was not checked before the SQLite upgrade.');
    }
    migrations.slice(version).forEach((migrate, index) => {
      if (typeof migrate === 'string') database.exec(migrate);
      else migrate(database);
      database.exec(`PRAGMA user_version = ${version + index + 1};`);
    });
    database.prepare('INSERT OR IGNORE INTO management_installation (id, key) VALUES (1, ?)').run(key);
    requireWorkflowInstallation(database, key);
    database.exec('COMMIT');
  } finally { database.close(); }
}
