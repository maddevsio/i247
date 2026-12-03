import { verifyReplacementWorkflowHead } from '../task/workflow-implementation.js';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { CliContext } from '../cli/input.js';
import { prettyJson } from '../output/json.js';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { decisionStage, readWorkflow } from '../config/workflow.js';
import { loadConfig } from '../config/file.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { managementKey, managementStopped, readManagement, recordedManagementRun, updateManagement } from './management-state.js';
import { readT3WorkflowSteps } from './t3-workflow-steps.js';

const runPrefixLength = 8;
const identifier = z.string().regex(/^[a-f0-9]{32}$/);
const manifestSchema = z.object({
  parent: identifier,
  repositoryPath: z.string().min(1).optional(),
  tasks: z.array(z.object({ issue: githubNumberSchema, head: commitShaSchema, child: identifier.optional(), replacementHead: commitShaSchema.optional(), recoverConflictRefusal: z.literal(true).optional() })).min(1),
});
const assignmentRow = z.object({
  run: z.string(), thread: z.string().min(1), environment: z.string().min(1), requirements: z.string().min(1),
  checkpoint: z.string(), finished: z.union([z.literal(0), z.literal(1)]), delivered: z.union([z.literal(0), z.literal(1)]), repository: z.string().nullable(), pr: githubNumberSchema.nullable(), head: commitShaSchema.nullable(), progress: z.string().nullable(),
});
const ciObservation = z.object({ stopped: z.literal(false), value: z.object({
  base: commitShaSchema, tested: commitShaSchema, runId: githubNumberSchema.nullable(),
}) });
const replacementPlan = z.object({ replacementHead: commitShaSchema });
const retainedReview = ciObservation.shape.value.extend({ stage: z.string(), delivery: z.literal(false), });
const stepSchema = z.object({ name: z.string(), kind: z.string(), status: z.string(), result: z.unknown() });
const stoppedReviewStep = z.object({
  name: z.literal('review-ci-0-initial'), kind: z.literal('step'), status: z.literal('completed'),
  result: z.strictObject({ stopped: z.literal(true) }),
});
const stoppedReviewChild = z.object({ status: z.literal('stopped'), detail: z.literal('Implementation candidate saved for restart') });
const conflictRefusal = z.object({ status: z.literal('stopped'), detail: z.literal('Configured decision lacks current CI evidence.') });
const conflictObservation = z.object({
  name: z.literal('review-ci-0-initial'), kind: z.literal('step'), status: z.literal('completed'),
  result: z.object({ stopped: z.literal(false), value: z.object({
    status: z.literal('stale'), reason: z.literal('pr_conflicts'), rework: z.string().trim().min(1),
  }) }),
});
const legacyResponse = z.object({ head: commitShaSchema, base: commitShaSchema, notes: z.string().trim().min(1), verdict: z.string().min(1), tested: z.string() });
type Request = z.infer<typeof manifestSchema>['tasks'][number];
type Row = z.infer<typeof assignmentRow>;

function reviewProgress(path: string, parent: string, request: Request, row: Row, stage: string) {
  const { run, steps } = reviewChild(parent, request, row);
  if (request.recoverConflictRefusal) return conflictRecovery(path, request, row, run, steps);
  const interrupted = interruptedBeforeDecision(steps, run.status);
  if (request.replacementHead) {
    const saved = confirmedStoppedReview(run, steps, row, request.issue);
    return replacementProgress(path, request, row, interrupted || saved);
  }
  const retained = interrupted ? interruptedReviewProgress(row, stage) : null;
  if (retained) return retained;
  return reviewEvidence(steps, request.head, stage);
}

function reviewChild(parent: string, request: Request, row: Row) {
  if (!request.child || row.head !== request.head) throw new VerbRefusal('Supply the exact candidate head and child run.');
  const start = `run-queued-task-${request.issue}/start`;
  const management = readT3WorkflowSteps(parent, [start]);
  const child = readT3WorkflowSteps(request.child, ['review-ci-0-initial', 'briefing-review', 'decision-review', 'record-review']);
  const launch = stepSchema.parse(management.steps[0]);
  if (management.run?.workflow !== 'i247-management' || launch.kind !== 'step' || launch.status !== 'completed' || launch.result !== request.child
    || child.run?.parentRunId !== parent || child.run.workflow !== 'i247-task-implementation') {
    throw new VerbRefusal('T3 did not confirm the child for the assigned queue entry.');
  }
  return { run: child.run, steps: stepSchema.array().parse(child.steps) };
}

function conflictRecovery(path: string, request: Request, row: Row, run: unknown, steps: z.infer<typeof stepSchema>[]) {
  if (!row.pr || !row.repository || row.delivered || row.progress !== null || request.replacementHead) {
    throw new VerbRefusal('Conflict recovery requires an undelivered assigned PR without competing recovery progress.');
  }
  if (!conflictRefusal.safeParse(run).success || !steps.some(step => conflictObservation.safeParse(step).success)
    || steps.some(step => step.name === 'briefing-review' || step.name === 'decision-review' || step.name === 'record-review')) {
    throw new VerbRefusal('T3 did not confirm the terminal conflict refusal before any review.');
  }
  verifyReplacementWorkflowHead(path, request.issue, row.repository, { pr: row.pr, head: request.head });
  return { reopenConflict: true as const, progress: null };
}

function confirmedStoppedReview(run: unknown, steps: z.infer<typeof stepSchema>[], row: Row, issue: number) {
  if (row.checkpoint !== `suspended-candidate-${issue}` || !stoppedReviewChild.safeParse(run).success) return false;
  if (steps.some(step => step.name === 'briefing-review' || step.name === 'decision-review' || step.name === 'record-review')) return false;
  return steps.some(step => stoppedReviewStep.safeParse(step).success);
}

function replacementProgress(path: string, request: Request, row: Row, interrupted: boolean) {
  const replacementHead = request.replacementHead!;
  if (!interrupted || !row.pr || !row.repository || replacementHead === row.head) {
    throw new VerbRefusal('Replacement requires an interrupted review and a different head on the assigned PR.');
  }
  const saved: unknown = JSON.parse(row.progress ?? 'null');
  const previous = replacementPlan.safeParse(saved);
  if (previous.success && previous.data.replacementHead !== replacementHead) {
    throw new VerbRefusal('A different replacement head is already planned.');
  }
  verifyReplacementWorkflowHead(path, request.issue, row.repository, { pr: row.pr, head: replacementHead });
  return { replacement: true as const, progress: { replacementHead } };
}

function interruptedBeforeDecision(steps: z.infer<typeof stepSchema>[], status: unknown) {
  const failed = steps.some(step => step.status === 'failed'
    && (step.name === 'briefing-review' && step.kind === 'agent' || step.name === 'review-ci-0-initial' && step.kind === 'step'));
  if (!failed || steps.some(step => step.name === 'decision-review' || step.name === 'record-review')) return false;
  if (status !== 'paused' && status !== 'cancelled') throw new VerbRefusal('The review child must be paused or cancelled.');
  return true;
}

function interruptedReviewProgress(row: Row, stage: string) {
  const progress = retainedReview.parse(JSON.parse(row.progress ?? 'null'));
  if (progress.stage !== stage) throw new VerbRefusal('The retained checkpoint is not at the configured review stage.');
  return { progress, interruptedReview: true as const };
}

function reviewEvidence(steps: z.infer<typeof stepSchema>[], head: string, stage: string) {
  const pending = steps.find(step => step.name === 'review-ci-0-initial' && step.status === 'completed');
  const response = steps.find(step => step.name === 'decision-review' && step.kind === 'agent' && step.status === 'completed');
  const failed = steps.find(step => step.name === 'record-review' && step.status === 'failed');
  if (!pending || !response || !failed) throw new VerbRefusal('The child lacks the completed review and failed publication receipts.');
  const { value } = ciObservation.parse(pending.result);
  const old = legacyResponse.parse(response.result);
  if (old.head !== head || old.base !== value.base || commitShaSchema.safeParse(old.tested).success) {
    throw new VerbRefusal('The review is not the matching legacy response with a malformed tested field.');
  }
  return { progress: { ...value, stage, delivery: false }, reviewNotes: old.notes };
}

function localProgress(root: string, parent: string, request: Request) {
  const ref = `refs/i247-recovery/${parent.slice(0, runPrefixLength)}/issue-${request.issue}`;
  const actual = execFileSync('git', ['-C', root, 'rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  if (actual !== request.head) throw new VerbRefusal(`The recovery ref ${ref} does not resolve to the expected local commit.`);
  return { recoveryHead: actual };
}

function sameProgress(saved: string, progress: object | null) {
  const old: unknown = JSON.parse(saved);
  return isDeepStrictEqual(old, progress);
}

export async function planStoppedQueue(path: string, input: unknown, apply = false) {
  const { parent, tasks, repositoryPath } = manifestSchema.parse(input);
  const config = loadConfig(path);
  const key = managementKey(path);
  const review = decisionStage(readWorkflow(config, config), 'review')?.id;
  if (!review || !config.workflow?.management) throw new VerbRefusal('Stopped queue recovery requires a declarative review stage.');
  if (new Set(tasks.map(row => row.issue)).size !== tasks.length) throw new VerbRefusal('Each recovery issue must appear once.');

  if (config.tasks.maxActive !== 1 && tasks.some(task => task.recoverConflictRefusal)) throw new VerbRefusal('Conflict recovery requires tasks.maxActive: 1.');

  const plan = (database: DatabaseSync) => {
    if (!managementStopped(database) || recordedManagementRun(database, key) !== parent) {
      throw new VerbRefusal('Recovery requires STOP on the selected management run.');
    }
    return tasks.map(request => planItem(database, path, parent, request, review, repositoryPath ?? config.root));
  };
  if (!apply) {
    const result = readManagement(config, path, plan);
    if (!result) throw new VerbRefusal('No saved installation state exists.');
    return result;
  }
  return updateManagement(config, key, database => {
    const verified = plan(database);
    for (const row of verified) {
      if ('unchanged' in row && row.unchanged) continue;
      database.prepare('UPDATE workflow_queue_task SET checkpoint = ?, finished = 0 WHERE run = ?').run(row.target, row.run);
      if (row.progress === null) continue;
      database.prepare(`INSERT INTO workflow_queue_checkpoint (run, progress) VALUES (?, ?)
        ON CONFLICT(run) DO UPDATE SET progress = excluded.progress`).run(row.run, JSON.stringify(row.progress));
    }
    return plan(database);
  });
}

function planItem(database: DatabaseSync, path: string, parent: string, request: Request, review: string, repositoryPath: string) {
  const row = assignmentRow.parse(database.prepare(`
    SELECT q.run, q.checkpoint, q.finished, a.requirements, w.thread, w.environment, c.repository, c.pr, c.head, p.progress,
      EXISTS (SELECT 1 FROM workflow_delivery d WHERE d.run = q.run AND d.completed = 1) AS delivered
    FROM workflow_queue_task q
    JOIN workflow_assignment a ON a.run = q.run
    JOIN workflow_implementer w ON w.run = q.run
    LEFT JOIN workflow_candidate c ON c.run = q.run
    LEFT JOIN workflow_queue_checkpoint p ON p.run = q.run
    WHERE q.parent = ? AND a.issue = ? AND (q.finished = 0 OR ?)
  `).get(parent, request.issue, Number(Boolean(request.recoverConflictRefusal))));
  const target = `suspended-candidate-${request.issue}`;
  if (request.recoverConflictRefusal) {
    if (!row.head || (!row.finished && row.checkpoint !== target)) {
      throw new VerbRefusal('Conflict recovery requires a finished assignment or its already suspended readback.');
    }
    return { issue: request.issue, ...row, ...reviewProgress(path, parent, request, row, review), target };
  }
  if (row.checkpoint === target && row.head === request.head && !request.child && !request.replacementHead) {
    return { issue: request.issue, ...row, target, unchanged: true as const };
  }
  const recovered = row.head === null
    ? { progress: localProgress(repositoryPath, parent, request) }
    : reviewProgress(path, parent, request, row, review);
  const { progress } = recovered;
  if (row.progress && !('replacement' in recovered) && (!sameProgress(row.progress, progress) || (row.checkpoint !== target && !('interruptedReview' in recovered)))) {
    throw new VerbRefusal(`Recovery would overwrite existing progress for #${request.issue}.`);
  }
  return { issue: request.issue, ...row, ...recovered, target };
}

export async function recoverStoppedQueue({ values, output }: CliContext) {
  const manifest = values['input-file'];
  if (!values.config || !manifest) throw new VerbRefusal('Pass --config and --input-file with the reviewed recovery manifest.');
  const input: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
  const planned = await planStoppedQueue(values.config, input, values.mode === 'apply-queue-recovery');
  output(planned, () => prettyJson(planned) + '\n');
}
