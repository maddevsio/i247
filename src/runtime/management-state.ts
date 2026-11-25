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
    database.prepare('INSERT OR IGNORE INTO management_run (key, run, workflow) VALUES (?, ?, ?)')
      .run(key, run.runId, run.workflow);
    const confirmed = database.prepare('SELECT run, workflow FROM management_run WHERE key = ?').get(key);
    if (confirmed?.run !== run.runId || confirmed.workflow !== run.workflow) {
      throw new VerbRefusal('T3 returned a different run for the confirmed management key.');
    }
    return run;
  });
}

export function currentManagementRun(config: FactoryConfig, key: string) {
  return updateManagement(config, key, database => assignmentRun(database, key));
}

export function requireWorkflowSelection(config: FactoryConfig, key: string, issue: number) {
  return updateManagement(config, key, database => {
    const run = assignmentRun(database, key);
    const row = database.prepare('SELECT a.requirements FROM workflow_assignment a JOIN workflow_coordinator c ON c.run = a.run WHERE a.run = ? AND a.issue = ?').get(run, issue);
    if (typeof row?.requirements !== 'string') throw new VerbRefusal('No coordinator assignment is recorded for this workflow issue.');
  });
}

export async function recordWorkflowAssignment(config: FactoryConfig, key: string, issue: number, observe: () => string, owner?: WorkflowThread & { run: string }) {
  const run = await updateManagement(config, key, database => assignmentRun(database, key));
  const requirements = observe();
  return updateManagement(config, key, database => {
    if (assignmentRun(database, key) !== run) throw new VerbRefusal('The management run changed during admission.');
    if (owner) {
      if (owner.run !== run) throw new VerbRefusal('Coordinator receipt no longer belongs to the current run.');
      database.prepare('INSERT OR IGNORE INTO workflow_coordinator (run, thread, environment) VALUES (?, ?, ?)').run(run, owner.threadId, owner.environment);
      const bound = database.prepare('SELECT thread, environment FROM workflow_coordinator WHERE run = ?').get(run);
      if (bound?.thread !== owner.threadId || bound.environment !== owner.environment) {
        throw new VerbRefusal('This workflow assignment belongs to another coordinator.');
      }
    }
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
  return withWorkflowAssignment(config, key, assignment, database => assertCandidate(database, assignment.run, candidate));
}

function assertCandidate(database: DatabaseSync, run: string, candidate: WorkflowCandidate) {
  const stored = database.prepare('SELECT 1 FROM workflow_candidate WHERE run = ? AND repository = ? AND pr = ? AND head = ?')
    .get(run, candidate.repository, candidate.pr, candidate.head);
  if (!stored) throw new VerbRefusal('CI and decisions require the recorded workflow candidate.');
}

export interface WorkflowDecision {
  purpose: 'review' | 'acceptance';
  thread: WorkflowThread;
  verdict: string;
  notes: string;
}

export function saveWorkflowDecision(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, decision: WorkflowDecision, publication?: string) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertCandidate(database, assignment.run, candidate);
    const { purpose, thread, verdict, notes } = decision;
    const worker = database.prepare('SELECT thread FROM workflow_implementer WHERE run = ?').get(assignment.run);
    const other = database.prepare('SELECT thread FROM workflow_decision WHERE run = ? AND purpose != ? AND thread = ?').get(assignment.run, purpose, thread.threadId);
    if (!worker || worker.thread === thread.threadId || other) throw new VerbRefusal('Workflow decisions require independent threads.');
    database.prepare(`
      INSERT OR IGNORE INTO workflow_decision (run, purpose, head, thread, environment, verdict, notes) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(assignment.run, purpose, candidate.head, thread.threadId, thread.environment, verdict, notes);
    const stored = database.prepare(`
      SELECT publication FROM workflow_decision WHERE run = ? AND purpose = ? AND head = ?
        AND thread = ? AND environment = ? AND verdict = ? AND notes = ?
    `).get(assignment.run, purpose, candidate.head, thread.threadId, thread.environment, verdict, notes);
    if (!stored || (publication && stored.publication && stored.publication !== publication)) throw new VerbRefusal('A different decision is already recorded for this candidate.');
    if (publication) database.prepare('UPDATE workflow_decision SET publication = ? WHERE run = ? AND purpose = ? AND head = ?')
      .run(publication, assignment.run, purpose, candidate.head);
  });
}

export function requireWorkflowApproval(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: WorkflowDecision['purpose'], verdict: string) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertCandidate(database, assignment.run, candidate);
    const row = database.prepare('SELECT publication, notes FROM workflow_decision WHERE run = ? AND purpose = ? AND head = ? AND verdict = ?')
      .get(assignment.run, purpose, candidate.head, verdict);
    if (typeof row?.publication !== 'string' || typeof row.notes !== 'string') throw new VerbRefusal(`Current candidate requires a published positive ${purpose} decision.`);
    return { publication: row.publication, notes: row.notes };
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
      CREATE TABLE IF NOT EXISTS workflow_coordinator (
        run TEXT PRIMARY KEY, thread TEXT NOT NULL, environment TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_implementer (
        run TEXT PRIMARY KEY, thread TEXT NOT NULL, environment TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_candidate (
        run TEXT PRIMARY KEY, repository TEXT NOT NULL, pr INTEGER NOT NULL, head TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflow_decision (
        run TEXT NOT NULL, purpose TEXT NOT NULL, head TEXT NOT NULL, thread TEXT NOT NULL,
        environment TEXT NOT NULL, verdict TEXT NOT NULL, notes TEXT NOT NULL, publication TEXT,
        PRIMARY KEY (run, purpose, head)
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
