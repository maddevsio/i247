import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';
import { safePath, stateLocation } from '../config/state/state-path.js';
import { VerbRefusal } from '../model/verb-refusal.js';

interface ManagementRun {
  runId: string;
  workflow: string;
  status: string;
}

export function managementKey(configPath: string) {
  return `i247-management-${createHash('sha256').update(realpathSync(configPath)).digest('hex')}`;
}

/** Observe persisted STOP before a workflow installation admits a new write. */
export function assertManagementRunning(config: FactoryConfig, configPath: string) {
  const path = safePath(join(stateLocation(config).directory, 'workflow.sqlite'));
  if (!existsSync(path)) return;
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(path, { readOnly: true });
  try {
    assertInstallation(database, managementKey(configPath));
    assertNotStopped(database);
  } finally {
    database.close();
  }
}

function assertInstallation(database: DatabaseSync, key: string) {
  if (database.prepare('SELECT key FROM management_installation WHERE id = 1').get()?.key !== key) {
    throw new VerbRefusal('Selected configuration belongs to another workflow installation. Choose a dedicated state.directory.');
  }
}

function assertNotStopped(database: DatabaseSync) {
  if (database.prepare('SELECT stopped FROM management_stop WHERE id = 1').get()) {
    throw new VerbRefusal('STOP is active for this installation.');
  }
}

export function recordManagementRun(config: FactoryConfig, key: string, start: () => ManagementRun) {
  return updateManagement(config, key, database => {
    assertNotStopped(database);
    const run = start();
    database.prepare(`
      INSERT INTO management_run (key, run, workflow) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET run = excluded.run, workflow = excluded.workflow
    `).run(key, run.runId, run.workflow);
    return run;
  });
}

export async function stopManagement(config: FactoryConfig, key: string) {
  await updateManagement(config, key, database => {
    database.exec('INSERT OR IGNORE INTO management_stop (id, stopped) VALUES (1, 1)');
  });
}

async function updateManagement<T>(config: FactoryConfig, key: string, operation: (database: DatabaseSync) => T) {
  const { directory } = stateLocation(config, true);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { DatabaseSync: OpenDatabase } = await import('node:sqlite');
  const database = new OpenDatabase(safePath(join(directory, 'workflow.sqlite')));
  try {
    database.exec(`
      PRAGMA busy_timeout = 35000;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS management_installation (
        id INTEGER PRIMARY KEY CHECK (id = 1), key TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS management_run (
        key TEXT PRIMARY KEY, run TEXT NOT NULL, workflow TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS management_stop (
        id INTEGER PRIMARY KEY CHECK (id = 1), stopped INTEGER NOT NULL CHECK (stopped = 1)
      );
    `);
    database.prepare('INSERT OR IGNORE INTO management_installation (id, key) VALUES (1, ?)').run(key);
    assertInstallation(database, key);
    const result = operation(database);
    database.exec('COMMIT');
    return result;
  } finally {
    database.close();
  }
}
