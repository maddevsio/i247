import type { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { FactoryConfig } from '../config.js';
import { safePath, stateLocation } from './path.js';
import { VerbRefusal } from '../../model/verb-refusal.js';

import revision1 from './migrations/0001-initial-schema.js';
import revision2 from './migrations/0002-management-facts.js';
import revision3 from './migrations/0003-exact-decisions.js';
import revision4 from './migrations/0004-management-policy.js';
import revision5 from './migrations/0005-workflow-delivery.js';
import revision6 from './migrations/0006-notifications.js';
import revision7 from './migrations/0007-fact-retention.js';
import revision8 from './migrations/0008-task-queue.js';
import revision9 from './migrations/0009-runtime-pin.js';
import revision10 from './migrations/0010-launch-keys.js';
import revision11 from './migrations/0011-queue-checkpoint.js';
import revision12 from './migrations/0012-batch-delivery.js';
import revision13 from './migrations/0013-reconcile-ready.js';
import revision14 from './migrations/0014-periodic-role-state.js';

import revision15 from './migrations/0015-clean-base-ci.js';

const migrations = [revision1, revision2, revision3, revision4, revision5, revision6, revision7, revision8, revision9, revision10, revision11, revision12, revision13, revision14, revision15];
const supportedLegacyLayout = 2;
export const exactDecisionRevision = 3;
export const workflowRuntimePinRevision = 9;
export const policyStorageRevision = 4;
export const deliveryStorageRevision = 5;
export const queueStorageRevision = 8;
export const decisionOriginRevision = 11;
export const scopeReconciliationRevision = 13;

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
