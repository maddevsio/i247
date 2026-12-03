import { completedCandidate } from '../delivery/receipt-observation.js';
import { assertReconciledHead, priorScopeHead } from './management-requirements-state.js';
import { reserveRuntimePin, type WorkflowRuntimePin } from './workflow-runtime-pin.js';
import { bindWorkflowCoordinator } from './workflow-coordinator-binding.js';
import { managementIntervals } from './management-intervals.js';
import { existsSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import type { FactoryConfig } from '../config/config.js';
import { decisionOriginRevision, exactDecisionRevision, queueStorageRevision, scopeReconciliationRevision, migrateWorkflowDatabase, requireWorkflowInstallation, requireWorkflowSchema, workflowDatabasePath } from '../config/state/workflow-migrations.js';
import { writeWorkflowPolicy } from '../config/state/workflow-policy.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { WorkflowAssignment, WorkflowCandidate, WorkflowThread } from './management-state-types.js';
export type { WorkflowAssignment, WorkflowCandidate, WorkflowThread } from './management-state-types.js';

interface ManagementRun {
  runId: string;
  workflow: string;
  status: string;
}

export function managementKey(configPath: string) {
  return `i247-management-${createHash('sha256').update(realpathSync(configPath)).digest('hex')}`;
}

/** Observe persisted STOP before a workflow installation admits a new write. */
export function assertManagementRunning(config: FactoryConfig, configPath: string, minimumRevision?: number) {
  readManagement(config, configPath, assertNotStopped, minimumRevision);
}

export function readManagement<T>(config: FactoryConfig, configPath: string, read: (database: DatabaseSync, revision: number) => T, minimumRevision?: number) {
  const path = workflowDatabasePath(config);
  if (!existsSync(path)) return null;
  const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(path, { readOnly: true });
  try {
    database.exec('BEGIN');
    const revision = requireWorkflowSchema(database, minimumRevision);
    requireWorkflowInstallation(database, managementKey(configPath));
    return read(database, revision);
  } finally {
    database.close();
  }
}

const taskStateRow = z.object({
  run: z.string(), issue: githubNumberSchema, requirements: z.string(),
  threadId: z.string().nullable(), environment: z.string().nullable(),
  repository: z.string().nullable(), pr: githubNumberSchema.nullable(), head: commitShaSchema.nullable(),
});
const taskDecisionRow = z.object({
  purpose: z.enum(['review', 'acceptance', 'acceptance-retry']),
  verdict: z.string(), notes: z.string(), publication: z.url(), base: z.string(), tested: z.string(), originRun: z.string(),
});

export function readWorkflowTaskState(config: FactoryConfig, configPath: string, issue: number, activeQueueOnly = false) {
  const key = managementKey(configPath);
  return readManagement(config, configPath, (database, revision) => {
    if (activeQueueOnly && revision < queueStorageRevision) return null;
    const join = revision >= queueStorageRevision
      ? 'JOIN workflow_assignment a ON a.run = m.run OR a.run IN (SELECT run FROM workflow_queue_task WHERE parent = m.run)'
      : 'JOIN workflow_assignment a ON a.run = m.run';
    const row = database.prepare(`
      SELECT a.run, a.issue, a.requirements, w.thread AS threadId, w.environment, c.repository, c.pr, c.head
      FROM management_run m ${join}
      LEFT JOIN workflow_implementer w ON w.run = a.run
      LEFT JOIN workflow_candidate c ON c.run = a.run
      WHERE m.key = ? AND a.issue = ?
      ${activeQueueOnly ? 'AND a.run IN (SELECT run FROM workflow_queue_task WHERE parent = m.run AND finished = 0)' : ''}
    `).get(key, issue);
    if (!row) return null;
    const { run, requirements, threadId, environment, repository, pr, head } = taskStateRow.parse(row);
    const candidate = repository && pr && head ? { repository, pr, head } : null;
    const decisions = candidate && revision >= exactDecisionRevision && (revision < scopeReconciliationRevision || !priorScopeHead(database, run, candidate.head)) ? taskDecisionRow.array().parse(database.prepare(`
      SELECT purpose, verdict, notes, publication, base, tested, ${revision >= decisionOriginRevision ? 'COALESCE(origin_run, run)' : 'run'} AS originRun FROM workflow_revision_decision
      WHERE run = ? AND head = ? AND publication IS NOT NULL ORDER BY purpose DESC
    `).all(run, candidate.head)) : [];
    return { assignment: { run, issue, requirements }, threadId, environment, candidate, decisions,
      delivered: completedCandidate(database, revision, run, candidate) };
  }, 1);
}

export function managementStopped(database: DatabaseSync) {
  return Boolean(database.prepare('SELECT stopped FROM management_stop WHERE id = 1').get());
}

function assertNotStopped(database: DatabaseSync) {
  if (managementStopped(database)) {
    throw new VerbRefusal('STOP is active for this installation.');
  }
}

export function recordManagementRun(config: FactoryConfig, key: string, start: () => ManagementRun | Promise<ManagementRun>, pin?: WorkflowRuntimePin) {
  const path = workflowDatabasePath(config, true);
  if (!existsSync(path)) migrateWorkflowDatabase(path, key);
  return recordWorkflowOperation(config, key, key, start, pin);
}

export async function recordWorkflowOperation(config: FactoryConfig, key: string, operation: string, start: () => ManagementRun | Promise<ManagementRun>, pin?: WorkflowRuntimePin) {
  await updateManagement(config, key, database => {
    assertNotStopped(database);
    if (database.prepare('SELECT 1 FROM management_run WHERE key = ? AND exact_ci = 0').get(operation)) {
      throw new VerbRefusal('The existing run uses the earlier decision policy. Use a separately configured workflow installation.');
    }
    reserveRuntimePin(database, operation, pin);
    if (operation === key && (config.workflow?.management || managementIntervals(config))) writeWorkflowPolicy(database, config, true);
  });

  const run = await start();
  const stopped = await updateManagement(config, key, database => {
    reserveRuntimePin(database, operation, pin);
    database.prepare('INSERT OR IGNORE INTO management_run (key, run, workflow, exact_ci) VALUES (?, ?, ?, 1)')
      .run(operation, run.runId, run.workflow);
    const confirmed = database.prepare('SELECT 1 FROM management_run WHERE key = ? AND run = ? AND workflow = ? AND exact_ci = 1')
      .get(operation, run.runId, run.workflow);
    if (!confirmed) {
      throw new VerbRefusal('T3 returned a different run for the confirmed management key.');
    }
    return managementStopped(database);
  });
  if (stopped) throw new VerbRefusal('STOP is active for this installation. The T3 launch receipt was retained.');
  return run;
}

export function currentManagementRun(config: FactoryConfig, key: string, operation = key) {
  return updateManagement(config, key, database => assignmentRun(database, operation));
}

export function requireWorkflowSelection(config: FactoryConfig, key: string, issue: number, finalizing = false) {
  return updateManagement(config, key, database => {
    const run = finalizing ? recordedManagementRun(database, key) : assignmentRun(database, key);
    const row = database.prepare(`
      SELECT a.run, a.requirements FROM workflow_assignment a
      LEFT JOIN workflow_queue_task q ON q.run = a.run
      JOIN workflow_coordinator c ON c.run = COALESCE(q.parent, a.run)
      WHERE c.run = ? AND a.issue = ?
    `).get(run, issue);
    if (typeof row?.requirements !== 'string') throw new VerbRefusal('No coordinator assignment is recorded for this workflow issue.');
    return { run: String(row.run), issue, requirements: row.requirements };
  });
}

export async function recordWorkflowAssignment(config: FactoryConfig, key: string, issue: number, observe: () => string, owner?: WorkflowThread & { run: string }) {
  const run = await updateManagement(config, key, database => assignmentRun(database, key));
  const requirements = observe();
  return updateManagement(config, key, database => {
    if (assignmentRun(database, key) !== run) throw new VerbRefusal('The management run changed during admission.');
    if (owner) bindWorkflowCoordinator(database, run, owner);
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

export function recordWorkflowCandidate(config: FactoryConfig, key: string, assignment: WorkflowAssignment, thread: WorkflowThread, candidate: WorkflowCandidate, previous?: WorkflowCandidate) {
  return updateManagement(config, key, database => {
    assertWorkflowAssignment(database, key, assignment, true);
    assertImplementer(database, assignment.run, thread);
    assertReconciledHead(database, assignment.run, candidate.head);
    if (previous) {
      if (previous.pr !== candidate.pr || previous.repository !== candidate.repository || previous.head === candidate.head) {
        throw new VerbRefusal('Rework requires a new head on the same assigned pull request.');
      }
      if (hasCandidate(database, assignment.run, candidate)) return candidate;
      if (!hasCandidate(database, assignment.run, previous)) throw new VerbRefusal('The recorded workflow candidate changed.');
    }
    database.prepare(`
      INSERT INTO workflow_candidate (run, repository, pr, head, previous_head) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(run) DO UPDATE SET repository = excluded.repository, pr = excluded.pr, head = excluded.head, previous_head = excluded.previous_head
    `).run(assignment.run, candidate.repository, candidate.pr, candidate.head, previous?.head ?? null);
    return candidate;
  });
}

export function requireWorkflowRework(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, thread: WorkflowThread) {
  return withWorkflowCandidate(config, key, assignment, candidate, database => assertImplementer(database, assignment.run, thread));
}

export function requireWorkflowCandidate(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate) {
  return withWorkflowAssignment(config, key, assignment, database => assertCandidate(database, assignment.run, candidate));
}

export function withWorkflowCandidate<T>(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, operation: (database: DatabaseSync) => T) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertCandidate(database, assignment.run, candidate);
    return operation(database);
  });
}

function assertCandidate(database: DatabaseSync, run: string, candidate: WorkflowCandidate) {
  assertReconciledHead(database, run, candidate.head);
  if (!hasCandidate(database, run, candidate)) throw new VerbRefusal('CI and decisions require the recorded workflow candidate.');
}

function hasCandidate(database: DatabaseSync, run: string, candidate: WorkflowCandidate) {
  return database.prepare('SELECT 1 FROM workflow_candidate WHERE run = ? AND repository = ? AND pr = ? AND head = ?')
    .get(run, candidate.repository, candidate.pr, candidate.head) !== undefined;
}

export interface WorkflowDecisionRevision {
  base: string;
  tested: string;
}

export interface WorkflowDecision {
  revision: WorkflowDecisionRevision;
  purpose: 'review' | 'acceptance';
  thread: WorkflowThread;
  verdict: string;
  notes: string;
}

export type WorkflowDecisionSlot = WorkflowDecision['purpose'] | 'acceptance-retry';

export function saveWorkflowDecision(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, decision: WorkflowDecision, publication?: string, slot: WorkflowDecisionSlot = decision.purpose, finalizing = false) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertCandidate(database, assignment.run, candidate);
    const { thread, verdict, notes, revision } = decision;
    const identity = [assignment.run, slot, candidate.head, revision.base, revision.tested] as const;
    const worker = database.prepare('SELECT thread FROM workflow_implementer WHERE run = ?').get(assignment.run);
    const other = database.prepare('SELECT thread FROM workflow_revision_decision WHERE run = ? AND purpose != ? AND thread = ?').get(assignment.run, slot, thread.threadId);
    if (!worker || worker.thread === thread.threadId || other) throw new VerbRefusal('Workflow decisions require independent threads.');
    database.prepare(`
      INSERT OR IGNORE INTO workflow_revision_decision (run, purpose, head, base, tested, thread, environment, verdict, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(...identity, thread.threadId, thread.environment, verdict, notes);
    const stored = database.prepare(`
      SELECT publication FROM workflow_revision_decision WHERE run = ? AND purpose = ? AND head = ? AND base = ? AND tested = ?
        AND thread = ? AND environment = ? AND verdict = ? AND notes = ?
    `).get(...identity, thread.threadId, thread.environment, verdict, notes);
    if (!stored || (publication && stored.publication && stored.publication !== publication)) throw new VerbRefusal('A different decision is already recorded for this candidate.');
    if (publication) database.prepare('UPDATE workflow_revision_decision SET publication = ? WHERE run = ? AND purpose = ? AND head = ? AND base = ? AND tested = ?')
      .run(publication, ...identity);
    return typeof stored.publication === 'string' ? stored.publication : null;
  }, finalizing);
}

export function requireWorkflowApproval(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, purpose: WorkflowDecision['purpose'], verdict: string, revision: WorkflowDecisionRevision) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertCandidate(database, assignment.run, candidate);
    const alternative = purpose === 'acceptance' ? 'acceptance-retry' : purpose;
    const row = database.prepare('SELECT publication, notes, purpose, COALESCE(origin_run, run) AS originRun FROM workflow_revision_decision WHERE run = ? AND purpose IN (?, ?) AND head = ? AND base = ? AND tested = ? AND verdict = ?')
      .get(assignment.run, purpose, alternative, candidate.head, revision.base, revision.tested, verdict);
    if (typeof row?.publication !== 'string' || typeof row.notes !== 'string') throw new VerbRefusal(`Current candidate requires a published positive ${purpose} decision for the exact CI revision.`);
    return { publication: row.publication, notes: row.notes, retry: row.purpose === 'acceptance-retry', originRun: String(row.originRun) };
  });
}

/** An original refusal is historical evidence for a retry, never a current approval. */
export function requireWorkflowAcceptanceRefusal(config: FactoryConfig, key: string, assignment: WorkflowAssignment, candidate: WorkflowCandidate, verdict: string) {
  return withWorkflowAssignment(config, key, assignment, database => {
    assertCandidate(database, assignment.run, candidate);
    const row = database.prepare(`SELECT publication, notes, base, tested, COALESCE(origin_run, run) AS originRun FROM workflow_revision_decision
      WHERE run = ? AND purpose = 'acceptance' AND head = ? AND verdict = ? AND publication IS NOT NULL ORDER BY rowid DESC LIMIT 1`)
      .get(assignment.run, candidate.head, verdict);
    if (typeof row?.publication !== 'string' || typeof row.notes !== 'string') throw new VerbRefusal('Current candidate requires a published original acceptance refusal.');
    return { publication: row.publication, notes: row.notes, originRun: String(row.originRun), revision: { base: String(row.base), tested: String(row.tested) } };
  });
}

export function withWorkflowAssignment<T>(config: FactoryConfig, key: string, assignment: WorkflowAssignment, operation: (database: DatabaseSync) => T, finalizing = false) {
  return updateManagement(config, key, database => {
    assertWorkflowAssignment(database, key, assignment, finalizing);
    return operation(database);
  });
}

function assertWorkflowAssignment(database: DatabaseSync, key: string, assignment: WorkflowAssignment, finalizing = false) {
  const current = finalizing ? recordedManagementRun(database, key) : assignmentRun(database, key);
  const row = database.prepare(`
    SELECT a.issue, a.requirements, q.parent FROM workflow_assignment a
    LEFT JOIN workflow_queue_task q ON a.run = q.run WHERE a.run = ?
  `).get(assignment.run);
  if ((row?.parent ?? assignment.run) !== current || row?.issue !== assignment.issue || row.requirements !== assignment.requirements) {
    throw new VerbRefusal('Workflow assignment no longer matches the confirmed management run and requirements.');
  }
}

function assertImplementer(database: DatabaseSync, run: string, thread: WorkflowThread) {
  const row = database.prepare('SELECT thread, environment FROM workflow_implementer WHERE run = ?').get(run);
  if (row?.thread !== thread.threadId || row.environment !== thread.environment) {
    throw new VerbRefusal('The current assignment is owned by another worker thread or environment.');
  }
}

export function assignmentRun(database: DatabaseSync, key: string) {
  assertNotStopped(database);
  return recordedManagementRun(database, key);
}

export class ManagementLaunchReceiptPending extends VerbRefusal {
  constructor() {
    super('The management workflow has no confirmed launch receipt.');
  }
}

export function recordedManagementRun(database: DatabaseSync, key: string) {
  const run = database.prepare('SELECT run FROM management_run WHERE key = ?').get(key)?.run;
  if (typeof run !== 'string') throw new ManagementLaunchReceiptPending();
  return run;
}

export async function stopManagement(config: FactoryConfig, key: string) {
  const path = workflowDatabasePath(config, true);
  if (!existsSync(path)) migrateWorkflowDatabase(path, key);
  await updateManagement(config, key, database => {
    database.exec('INSERT OR IGNORE INTO management_stop (id, stopped) VALUES (1, 1)');
  });
}

export async function updateManagement<T>(config: FactoryConfig, key: string, operation: (database: DatabaseSync) => T) {
  const path = workflowDatabasePath(config, true);
  if (!existsSync(path)) throw new ManagementLaunchReceiptPending();
  const { DatabaseSync: OpenDatabase } = await import('node:sqlite');
  const database = new OpenDatabase(path);
  try {
    database.exec('PRAGMA busy_timeout = 35000; BEGIN IMMEDIATE;');
    requireWorkflowSchema(database);
    requireWorkflowInstallation(database, key);
    const result = operation(database);
    database.exec('COMMIT');
    return result;
  } finally { database.close(); }
}
