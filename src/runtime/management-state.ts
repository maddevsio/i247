import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { FactoryConfig } from '../config/config.js';
import { safePath, stateLocation } from '../config/state/state-path.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export interface WorkflowAssignment {
  run: string;
  issue: number;
  requirements: string;
}

export interface WorkflowCandidate {
  repository: string;
  pr: number;
  head: string;
}

export interface WorkflowThread {
  threadId: string;
  environment: string;
}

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

export async function recordWorkflowAssignment(config: FactoryConfig, key: string, issue: number, observe: () => string) {
  const run = await updateManagement(config, key, database => assignmentRun(database, key));
  const requirements = observe();
  return updateManagement(config, key, database => {
    if (assignmentRun(database, key) !== run) throw new VerbRefusal('The management run changed during admission.');
    const previous = database.prepare('SELECT issue, requirements FROM workflow_assignment WHERE run = ?').get(run);
    if (previous && (previous.issue !== issue || previous.requirements !== requirements)) {
      throw new VerbRefusal('The assigned issue or its approved requirements changed.');
    }
    database.prepare('INSERT OR IGNORE INTO workflow_assignment (run, issue, requirements) VALUES (?, ?, ?)').run(run, issue, requirements);
    return { run, issue, requirements };
  });
}

export function bindWorkflowImplementer(config: FactoryConfig, key: string, assignment: WorkflowAssignment, thread: WorkflowThread) {
  return withWorkflowAssignment(config, key, assignment, database => {
    database.prepare('INSERT OR IGNORE INTO workflow_implementer (run, thread, environment) VALUES (?, ?, ?)').run(assignment.run, thread.threadId, thread.environment);
    assertImplementer(database, assignment.run, thread);
    return thread;
  });
}

export function recordWorkflowCandidate(config: FactoryConfig, key: string, assignment: WorkflowAssignment, thread: WorkflowThread, candidate: WorkflowCandidate) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertImplementer(database, assignment.run, thread);
    database.prepare(`
      INSERT INTO workflow_candidate (run, repository, pr, head) VALUES (?, ?, ?, ?)
      ON CONFLICT(run) DO UPDATE SET repository = excluded.repository, pr = excluded.pr, head = excluded.head
    `).run(assignment.run, candidate.repository, candidate.pr, candidate.head);
    return candidate;
  });
}

export function requireWorkflowCandidate(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  return withWorkflowAssignment(config, key, assignment, database => {
    const stored = database.prepare('SELECT repository, pr, head FROM workflow_candidate WHERE run = ?').get(assignment.run);
    if (stored?.repository !== candidate.repository || stored.pr !== candidate.pr || stored.head !== candidate.head) {
      throw new VerbRefusal('CI requires the recorded workflow candidate.');
    }
  });
}

function withWorkflowAssignment<T>(config: FactoryConfig, key: string, assignment: WorkflowAssignment, operation: (database: DatabaseSync) => T) {
  return updateManagement(config, key, database => {
    assertWorkflowAssignment(database, key, assignment);
    return operation(database);
  });
}

function assertWorkflowAssignment(database: DatabaseSync, key: string, assignment: WorkflowAssignment) {
  const current = assignmentRun(database, key);
  const row = database.prepare('SELECT issue, requirements FROM workflow_assignment WHERE run = ?').get(current);
  if (current !== assignment.run || row?.issue !== assignment.issue || row.requirements !== assignment.requirements) {
    throw new VerbRefusal('Workflow assignment no longer matches the confirmed management run and requirements.');
  }
}

function assertImplementer(database: DatabaseSync, run: string, thread: WorkflowThread) {
  const row = database.prepare('SELECT thread, environment FROM workflow_implementer WHERE run = ?').get(run);
  if (row?.thread !== thread.threadId || row.environment !== thread.environment) {
    throw new VerbRefusal('The current assignment is owned by another worker thread or environment.');
  }
}

function assignmentRun(database: DatabaseSync, key: string) {
  assertNotStopped(database);
  const run = database.prepare('SELECT run FROM management_run WHERE key = ?').get(key)?.run;
  if (typeof run !== 'string') throw new VerbRefusal('The management workflow has no confirmed launch receipt.');
  return run;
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
      CREATE TABLE IF NOT EXISTS workflow_assignment (
        run TEXT PRIMARY KEY, issue INTEGER NOT NULL UNIQUE, requirements TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_implementer (
        run TEXT PRIMARY KEY, thread TEXT NOT NULL, environment TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_candidate (
        run TEXT PRIMARY KEY, repository TEXT NOT NULL, pr INTEGER NOT NULL, head TEXT NOT NULL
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
