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

const schemaV4 = `
    CREATE TABLE management_policy (
      revision INTEGER PRIMARY KEY, contract TEXT NOT NULL, above REAL, host_config TEXT NOT NULL
    );
  `;

const schemaV5 = `
    CREATE TABLE workflow_delivery (
      run TEXT NOT NULL, repository TEXT NOT NULL, pr INTEGER NOT NULL, head TEXT NOT NULL,
      base_ref TEXT NOT NULL, base TEXT NOT NULL, tested TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (run, repository, pr, head)
    );
  `;

const schemaV6 = `
    CREATE TABLE workflow_notification (
      id TEXT PRIMARY KEY, event TEXT NOT NULL
    );
    CREATE TABLE workflow_notification_route (
      id TEXT NOT NULL REFERENCES workflow_notification(id), channel TEXT NOT NULL,
      sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
      PRIMARY KEY (id, channel)
    );
  `;

const schemaV7 = `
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

const schemaV8 = `
  CREATE TABLE workflow_queue_task (
    run TEXT PRIMARY KEY REFERENCES workflow_assignment(run),
    parent TEXT NOT NULL, checkpoint TEXT NOT NULL, finished INTEGER NOT NULL DEFAULT 0,
    UNIQUE(parent, checkpoint)
  );
`;

const schemaV9 = `
    CREATE TABLE workflow_runtime_pin (
      operation TEXT PRIMARY KEY, source TEXT, sha TEXT
    );
  `;

const schemaV10 = `
    ALTER TABLE management_run ADD COLUMN launch_key TEXT;
    ALTER TABLE management_stop ADD COLUMN restart_key TEXT;
  `;

const schemaV11 = `
    ALTER TABLE workflow_revision_decision ADD COLUMN origin_run TEXT;
    CREATE TABLE workflow_queue_checkpoint (
      run TEXT PRIMARY KEY REFERENCES workflow_assignment(run), progress TEXT NOT NULL
    );
  `;

const schemaV12 = `
  ALTER TABLE workflow_delivery ADD COLUMN batch_candidate TEXT;
  ALTER TABLE workflow_delivery ADD COLUMN batch_run TEXT;
  CREATE TABLE workflow_batch_ready (
    run TEXT PRIMARY KEY REFERENCES workflow_queue_task(run), pr INTEGER NOT NULL, head TEXT NOT NULL,
    base TEXT NOT NULL, tested TEXT NOT NULL
  );
  CREATE TABLE workflow_batch_plan (
    parent TEXT PRIMARY KEY, plan TEXT NOT NULL
  );
`;

const migrations = [adoptInitialSchema, schemaV2, schemaV3, schemaV4, schemaV5, schemaV6, schemaV7, schemaV8, schemaV9, schemaV10, schemaV11, schemaV12];
const supportedLegacyLayout = 2;
export const exactDecisionRevision = 3;
export const workflowRuntimePinRevision = 9;
export const policyStorageRevision = 4;
export const queueStorageRevision = 8;

function tableExists(database: DatabaseSync, name: string) {
  return database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

function compatibilityVersion(database: DatabaseSync) {
  return Number(database.prepare('PRAGMA user_version').get()!.user_version);
}

function schemaVersion(database: DatabaseSync) {
  const compatibility = compatibilityVersion(database);
  if (compatibility < 1 || compatibility > supportedLegacyLayout || !tableExists(database, 'workflow_schema')) return compatibility;
  return Number(database.prepare('SELECT revision FROM workflow_schema WHERE id = 1').get()!.revision);
}

export function requireWorkflowSchema(database: DatabaseSync, minimumRevision = migrations.length) {
  const version = schemaVersion(database);
  if (compatibilityVersion(database) > supportedLegacyLayout || version < minimumRevision) refuseVersion(version);
  return version;
}

function refuseVersion(version: number): never {
  throw new VerbRefusal(`Unsupported workflow SQLite schema version ${version}; run i247 update with a compatible release.`);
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

function installedRuns(database: DatabaseSync, key: string, version: number, includeCurrent = false): PriorWorkflowRun[] {
  if (!tableExists(database, 'management_run')) return [];
  requireWorkflowInstallation(database, key);
  const legacy = !includeCurrent && version >= exactDecisionRevision ? ' WHERE exact_ci = 0' : '';
  return database.prepare(`SELECT key, run, workflow FROM management_run${legacy} ORDER BY key`).all()
    .map(row => ({ key: String(row.key), run: String(row.run), workflow: String(row.workflow) }));
}

/** Recheck prior workflow policy even when a failed activation left the additive DDL in place. */
export function inspectWorkflowUpgrade(path: string, key: string, includeCurrent = false): PriorWorkflowRun[] {
  if (!existsSync(path)) return [];
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(safePath(path), { readOnly: true });
  try {
    const version = schemaVersion(database);
    if (version > migrations.length || compatibilityVersion(database) > supportedLegacyLayout) refuseVersion(version);
    return installedRuns(database, key, version, includeCurrent);
  }
  finally { database.close(); }
}

/** Create or advance the installation using the migrations of the prepared release. */
export function migrateWorkflowDatabase(path: string, key: string, checkedTerminalRuns: readonly PriorWorkflowRun[] = [], includeCurrent = false): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(safePath(path));
  try {
    database.exec('PRAGMA busy_timeout = 35000; BEGIN IMMEDIATE;');
    const version = schemaVersion(database);
    if (version < 0 || version > migrations.length || compatibilityVersion(database) > supportedLegacyLayout) refuseVersion(version);
    if (!isDeepStrictEqual(installedRuns(database, key, version, includeCurrent), checkedTerminalRuns)) {
      throw new VerbRefusal('The recorded management run changed or was not checked before the SQLite upgrade.');
    }
    migrations.slice(version).forEach(migrate => {
      if (typeof migrate === 'string') database.exec(migrate);
      else migrate(database);
    });
    if (version === 0) database.exec('PRAGMA user_version = 1');
    if (version < migrations.length) {
      database.prepare('INSERT OR REPLACE INTO workflow_schema (id, revision) VALUES (1, ?)').run(migrations.length);
    }
    database.prepare('INSERT OR IGNORE INTO management_installation (id, key) VALUES (1, ?)').run(key);
    requireWorkflowInstallation(database, key);
    database.exec('COMMIT');
  } finally { database.close(); }
}
