import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { loadConfig } from '../config/file.js';
import { moveBatchPlan } from '../delivery/workflow-batch-state.js';
import { t3Environment } from '../config/t3-selectors.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { bindWorkflowCoordinator } from './workflow-coordinator-binding.js';
import { queueTaskKey } from './management-queue-scope.js';
import { assignmentRun, managementKey, managementStopped, recordedManagementRun, updateManagement } from './management-state.js';
import type { WorkflowAssignment, WorkflowThread } from './management-state-types.js';

const checkpoint = 'suspended-candidate-';
const terminalDelivery = z.object({
  reason: z.string().nullable(), report: z.string(), notified: z.boolean(),
  receipt: z.object({ run: z.string(), name: z.string(), threadId: z.string() }).optional(),
});
const progressSchema = z.object({
  base: commitShaSchema.nullable(), tested: commitShaSchema.nullable(), runId: githubNumberSchema.nullable(), delivery: z.boolean(), stage: z.string().min(1).optional(),
  terminal: terminalDelivery.optional(),
});

const localRecovery = z.object({ recoveryHead: commitShaSchema });
const reconciliationSchema = z.object({ retiredHead: commitShaSchema });
const replacement = z.object({ replacementHead: commitShaSchema });
const savedProgressSchema = z.union([progressSchema, reconciliationSchema, localRecovery, replacement]);

function savedQueueProgress(database: DatabaseSync, run: string) {
  const row = database.prepare('SELECT progress FROM workflow_queue_checkpoint WHERE run = ?').get(run);
  return row ? savedProgressSchema.parse(JSON.parse(String(row.progress))) : undefined;
}

function isTerminalDelivery(progress: z.infer<typeof savedProgressSchema> | undefined) {
  return progress !== undefined && 'terminal' in progress && progress.terminal !== undefined;
}

export function saveQueueCandidateOnStop(path: string, assignment: WorkflowAssignment, progress?: z.infer<typeof savedProgressSchema>) {
  const config = loadConfig(path);
  const key = managementKey(path);
  return updateManagement(config, key, database => {
    const parent = recordedManagementRun(database, key);
    const stopped = managementStopped(database);
    const suspended = checkpoint + assignment.issue;
    const existing = savedQueueProgress(database, assignment.run);
    const recovery = existing && 'recoveryHead' in existing ? existing : undefined;
    if (!stopped && recovery && !database.prepare('SELECT 1 FROM workflow_candidate WHERE run = ?').get(assignment.run)) return false;
    const terminal = isTerminalDelivery(progress);
    const preserve = stopped || terminal;
    const reconciliation = progress !== undefined && 'retiredHead' in progress;
    const marked = database.prepare(`
      UPDATE workflow_queue_task SET checkpoint = ?
      WHERE run = ? AND parent = ? AND (finished = 0 OR (? AND checkpoint = ?))
        AND (? OR EXISTS (SELECT 1 FROM workflow_candidate WHERE run = ?))
        AND (? OR checkpoint = ?)
    `).run(preserve ? suspended : `resumed-candidate-${assignment.issue}`, assignment.run, parent, Number(terminal), suspended, Number(reconciliation || recovery !== undefined), assignment.run, Number(preserve), suspended);
    if (!preserve) return false;
    if (marked.changes !== 1) throw new VerbRefusal('STOP could not save the current queue candidate.');
    const preserved = progress ?? retainedRecovery(database, assignment.run, existing);
    if (preserved) database.prepare(`
      INSERT INTO workflow_queue_checkpoint (run, progress) VALUES (?, ?)
      ON CONFLICT(run) DO UPDATE SET progress = excluded.progress
    `).run(assignment.run, JSON.stringify(savedProgressSchema.parse(preserved)));
    else database.prepare('DELETE FROM workflow_queue_checkpoint WHERE run = ?').run(assignment.run);
    return stopped;
  });
}

function retainedRecovery(database: DatabaseSync, run: string, progress: z.infer<typeof savedProgressSchema> | undefined) {
  if (!progress) return undefined;
  if ('recoveryHead' in progress) return progress;
  if (!('replacementHead' in progress)) return undefined;
  const current = database.prepare('SELECT head FROM workflow_candidate WHERE run = ?').get(run);
  return current?.head === progress.replacementHead ? undefined : progress;
}

/** STOP takes precedence over reporting and releasing an interrupted child. */
export function retainInterruptedQueueTask(path: string, assignment: WorkflowAssignment) {
  const config = loadConfig(path);
  const key = managementKey(path);
  return updateManagement(config, key, database => {
    if (!managementStopped(database)) return false;
    const parent = recordedManagementRun(database, key);
    database.prepare(`
      UPDATE workflow_queue_task SET checkpoint = ?
      WHERE run = ? AND parent = ? AND finished = 0
        AND (EXISTS (SELECT 1 FROM workflow_candidate WHERE run = ?)
          OR EXISTS (SELECT 1 FROM workflow_queue_checkpoint WHERE run = ?))
    `).run(checkpoint + assignment.issue, assignment.run, parent, assignment.run, assignment.run);
    return true;
  });
}

const savedCandidate = z.object({
  run: z.string(), issue: githubNumberSchema, requirements: z.string(),
  repository: z.string().nullable(), pr: githubNumberSchema.nullable(), head: commitShaSchema.nullable(), threadId: z.string(), environment: z.string(),
  finished: z.union([z.literal(0), z.literal(1)]),
  progress: z.string().transform(value => savedProgressSchema.parse(JSON.parse(value))).nullable(),
});

function suspendedCandidates(database: DatabaseSync, parent: string) {
  return savedCandidate.array().parse(database.prepare(`
    SELECT q.run, a.issue, a.requirements, c.repository, c.pr, c.head, w.thread AS threadId, w.environment, p.progress, q.finished
    FROM workflow_queue_task q
    JOIN workflow_assignment a ON a.run = q.run
    LEFT JOIN workflow_candidate c ON c.run = q.run
    JOIN workflow_implementer w ON w.run = q.run
    LEFT JOIN workflow_queue_checkpoint p ON p.run = q.run
    WHERE q.parent = ? AND q.checkpoint = ? || a.issue
      AND (q.finished = 0 OR json_extract(p.progress, '$.terminal.notified') = 0)
    ORDER BY a.issue
  `).all(parent, checkpoint));
}

export function resumeQueueCandidates(path: string, parent: string, coordinator: Omit<WorkflowThread, 'environment'> & { environment?: string }) {
  const config = loadConfig(path);
  const key = managementKey(path);
  return updateManagement(config, key, database => {
    if (assignmentRun(database, key) !== parent) throw new VerbRefusal('Candidate resume requires the current management run.');
    const saved = suspendedCandidates(database, parent);
    if (saved.length) {
      const environment = t3Environment(config);
      if (!environment || coordinator.environment && coordinator.environment !== environment) throw new VerbRefusal('Coordinator receipt belongs to another environment.');
      bindWorkflowCoordinator(database, parent, { ...coordinator, environment, run: parent });
    }
    return saved.map(resumeSavedCandidate);
  });
}

function resumeSavedCandidate({ run, issue, requirements, repository, pr, head, threadId, environment, progress, finished }: z.infer<typeof savedCandidate>) {
  const assignment = { run, issue, requirements };
  const worker = { threadId, environment };
  const candidate = repository && pr && head ? { repository, pr, head } : null;
  if (progress && 'retiredHead' in progress) return { assignment, candidate, worker, progress: null, reconciliation: progress };
  if (!candidate && progress && 'recoveryHead' in progress) return { assignment, candidate, worker, progress: null, recoveryHead: progress.recoveryHead };
  if (!candidate) throw new VerbRefusal(`Issue #${issue} has no candidate in its saved checkpoint.`);
  if (progress && 'replacementHead' in progress) return { assignment, candidate, worker, progress: null, replacementHead: progress.replacementHead };
  return { assignment, candidate, worker, progress: progress && 'recoveryHead' in progress ? null : progress, ...(finished && { released: true }) };
}

export function moveSuspendedCandidates(database: DatabaseSync, parent: string, replacement: string) {
  const saved = suspendedCandidates(database, parent);
  const reassigned = new Map<string, string>();
  database.exec('PRAGMA defer_foreign_keys = ON');
  for (const { run, issue } of saved) {
    const replacementTask = queueTaskKey(replacement, issue);
    reassigned.set(run, replacementTask);
    database.prepare('UPDATE workflow_assignment SET run = ? WHERE run = ?').run(replacementTask, run);
    database.prepare('UPDATE workflow_queue_task SET run = ?, parent = ? WHERE run = ?').run(replacementTask, replacement, run);
    for (const table of ['workflow_implementer', 'workflow_candidate', 'workflow_queue_checkpoint', 'workflow_delivery', 'workflow_batch_ready', 'workflow_scope_reconciliation']) {
      database.prepare(`UPDATE ${table} SET run = ? WHERE run = ?`).run(replacementTask, run);
    }
    database.prepare('UPDATE workflow_revision_decision SET origin_run = COALESCE(origin_run, run), run = ? WHERE run = ?').run(replacementTask, run);
  }
  moveBatchPlan(database, parent, replacement, reassigned);
}

export function requireSavedQueueCandidates(database: DatabaseSync, parent: string) {
  const saved = new Set(suspendedCandidates(database, parent).map(row => row.issue));
  const pending = database.prepare(`
    SELECT a.issue FROM workflow_assignment a
    LEFT JOIN workflow_queue_task q ON q.run = a.run
    WHERE (q.parent = ? AND q.finished = 0)
      OR (a.run = ? AND NOT EXISTS (SELECT 1 FROM workflow_delivery d WHERE d.run = a.run AND d.completed = 1))
    ORDER BY a.issue
  `).all(parent, parent).find(row => !saved.has(Number(row.issue)));
  if (pending) throw new VerbRefusal(`Issue #${pending.issue} has an unfinished checkpoint in management workflow ${parent}.`);
}
