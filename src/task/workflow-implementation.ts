import { confirmedStartupBriefing } from '../bootstrap/startup-receipt.js';
import { githubNotFound } from '../github/native.js';
import { GithubTransient } from '../github/limit-error.js';
import { runWorkflowCheck } from '../runtime/workflow-check-process.js';
import { reviewBeforeCi } from '../config/workflow.js';
import { queueCapacity } from '../runtime/management-queue-scope.js';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { notifyWorkflowEvent } from '../notifications/workflow-notification.js';
import { z } from 'zod';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/file.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { closesIssue } from '../github/repository-alias.js';
import { github } from '../pr/observation.js';
import { assertManagementRunning, bindWorkflowImplementer, managementKey, readWorkflowTaskState, recordWorkflowCandidate, requireWorkflowRework, type WorkflowAssignment, type WorkflowCandidate } from '../runtime/management-state.js';
import { readTaskAgentReceipt, verifyTaskAgentReceipt } from '../runtime/workflow-receipts.js';
import { assignWorkflowTask, assertCurrentWorkflowScope, WorkflowRequirementsChanged } from './workflow-task-admission.js';

import { observeRequirementsChange } from './workflow-requirements.js';
import { workflowRole } from '../runtime/workflow-role.js';

const defaultBranch = z.object({ default_branch: z.string().min(1) });
const submissionSchema = z.object({ pr: githubNumberSchema, head: commitShaSchema });
const repositorySchema = z.object({ full_name: z.string() });
const refSchema = z.object({ ref: z.string(), repo: repositorySchema });
const pullSchema = z.object({
  number: z.int().positive(), state: z.literal('open'), draft: z.literal(false),
  body: z.string(), head: refSchema.extend({ sha: commitShaSchema }), base: refSchema,
});
const threadSchema = z.object({ threadId: z.string().min(1), environment: z.string().optional() });
type Thread = z.input<typeof threadSchema>;
const defaultReworkLimit = 5;
type Submission = { pr: number; head: string };
type Rework = { attempt: number; previous: WorkflowCandidate };
class RejectedCandidate extends VerbRefusal {}

function candidateRoute(config: ReturnType<typeof loadConfig>) {
  const workflow = config.workflow;
  if (!workflow?.management) return undefined;
  return {
    initial: workflow.initial,
    stages: Object.entries(workflow.stages).map(([id, stage]) => {
      let operation = stage.criteria.includes('TASK-IMPL') ? 'implementation' : 'delivery';
      if (stage.terminal) operation = 'terminal';
      else if ('check' in stage.owner) operation = 'ci';
      else if ('decision' in stage.owner) operation = stage.owner.decision;
      return { id, operation, transitions: stage.transitions };
    }),
  };
}

export function implementationRoute(configPath: string, issue: number) {
  const config = loadConfig(configPath);
  assertManagementRunning(config, configPath);
  return resolveImplementationRoute(configPath, issue, config);
}

function resolveImplementationRoute(configPath: string, issue: number, config: ReturnType<typeof loadConfig>) {
  const installation = config.t3?.management;
  const repository = config.githubReadiness?.repository;
  if (!installation || (installation.params.issue !== issue && !(queueCapacity(config) && readWorkflowTaskState(config, configPath, issue))) || !repository) {
    throw new VerbRefusal('No authorized implementer profile is configured for this workflow issue.');
  }
  const role = workflowRole(config, 'work.submit');
  const profile = config.profiles[config.roles[role].profile];
  const base = installation.params.taskBase ?? defaultBranch.parse(github(`repos/${repository}`)).default_branch;
  const localCheck = config.ci.localCheck === 'quick' ? 'quick' as const : 'check' as const;
  return { project: t3Project(config)!, role, repository, base, localCheck, reviewBeforeCi: reviewBeforeCi(config), reworkLimit: installation.reworkLimit ?? defaultReworkLimit, taskRoute: candidateRoute(config), branch: `i247/issue-${issue}`,
    model: { instanceId: profile.provider, model: profile.model } };
}


export async function bindImplementation(configPath: string, assignment: WorkflowAssignment, receipt: Thread) {
  const { config, thread } = worker(configPath, receipt);
  const confirmed = await readTaskAgentReceipt(assignment.run, 'open-implementer', thread);
  if (!confirmedStartupBriefing(confirmed.result, 'open-implementer')) throw new VerbRefusal('Implementer briefing was not confirmed.');
  const bound = await bindWorkflowImplementer(config, managementKey(configPath), assignment, thread);
  await notifyWorkflowEvent(config, configPath, {
    type: 'task-started', payload: { issue: assignment.issue, threadId: bound.threadId, environmentId: bound.environment },
  }, [assignment.run, String(assignment.issue)], confirmed.runId);
  return bound;
}

function worker(configPath: string, receipt: Thread) {
  const config = loadConfig(configPath);
  const { threadId, environment } = threadSchema.parse(receipt);
  const expected = t3Environment(config);
  if (!expected || environment && environment !== expected) throw new VerbRefusal('Worker receipt belongs to another T3 environment.');
  authorize(config, { role: workflowRole(config, 'work.submit'), sessionId: threadId }, 'work.submit');
  return { config, thread: { threadId, environment: expected } };
}

export async function prepareImplementationRework(configPath: string, assignment: WorkflowAssignment, receipt: Thread, candidate: WorkflowCandidate) {
  const { config, thread } = worker(configPath, receipt);
  assertCurrentWorkflowScope(await assignWorkflowTask(configPath, assignment.issue), assignment, 'implementation submission');
  await requireWorkflowRework(config, managementKey(configPath), assignment, candidate, thread);
  return true;
}

export function assignedImplementationWorker(configPath: string, assignment: WorkflowAssignment) {
  const config = loadConfig(configPath);
  assertManagementRunning(config, configPath);
  const state = readWorkflowTaskState(config, configPath, assignment.issue, true);
  if (!state?.threadId || !state.environment || state.assignment.run !== assignment.run || state.assignment.requirements !== assignment.requirements) {
    throw new VerbRefusal('Candidate correction requires the current assigned worker.');
  }
  return { threadId: state.threadId, environment: state.environment };
}

export async function submitImplementation(configPath: string, assignment: WorkflowAssignment, receipt: Thread, submission: Submission, rework?: Rework, step = rework ? `rework-implementation-${rework.attempt}` : 'implement-approved-issue', recheck?: number) {
  const { config, thread } = worker(configPath, receipt);
  const receiptValue = submissionSchema.parse(await verifyTaskAgentReceipt(assignment.run, step, thread, 'open-implementer', recheck));
  if (receiptValue.pr !== submission.pr || receiptValue.head !== submission.head) {
    throw new VerbRefusal('Implementation submission differs from the verified T3 step result.');
  }
  const route = resolveImplementationRoute(configPath, assignment.issue, config);
  assertCurrentWorkflowScope(await assignWorkflowTask(configPath, assignment.issue, true), assignment, 'implementation submission');
  verifyWorkflowPull(route, assignment.issue, submission);
  return recordWorkflowCandidate(config, managementKey(configPath), assignment, thread,
    { repository: route.repository, pr: submission.pr, head: submission.head }, rework?.previous);
}

type Registration = { candidate: WorkflowCandidate } | { refusal: string } | { retryAfterMs: number }
  | { reconcile: string; retiredHead: string } | { blocked: string } | { stopped: true; retiredHead: string };
const registrationRetryMs = 2_000;

export async function registerImplementation(configPath: string, assignment: WorkflowAssignment, thread: Thread, submission: Submission,
  rework: Rework | null, step: string, signal?: AbortSignal, recheck?: number): Promise<Registration> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'registerImplementation', [configPath, assignment, thread, submission, rework, step, null, recheck], signal);
  try {
    return { candidate: await submitImplementation(configPath, assignment, thread, submission, rework ?? undefined, step, recheck ?? undefined) };
  } catch (error) {
    if (error instanceof WorkflowRequirementsChanged) return observeReconciliation(configPath, assignment, submission.head);
    if (error instanceof GithubTransient) return { retryAfterMs: error.retryAfterMs ?? registrationRetryMs };
    if (!(error instanceof RejectedCandidate)) throw error;
    return { refusal: error.message };
  }
}

function observeReconciliation(path: string, assignment: WorkflowAssignment, head: string): Registration {
  const observed = observeRequirementsChange(path, assignment);
  if ('stopped' in observed && observed.stopped) return { stopped: true, retiredHead: head };
  if ('blocked' in observed && observed.blocked) return { blocked: observed.blocked };
  if (observed.requirements && observed.requirements !== assignment.requirements) return { reconcile: observed.requirements, retiredHead: head };
  return { retryAfterMs: registrationRetryMs };
}

/** Validate the assigned GitHub route against the current pull request snapshot. */
function readCandidatePull(repository: string, pr: number) {
  try {
    return github(`repos/${repository}/pulls/${pr}`);
  } catch (error) {
    if (!githubNotFound(error)) throw error;
    throw new RejectedCandidate(`GitHub PR #${pr} was not found in ${repository}. Submit the number and head SHA of the open PR for this assignment.`);
  }
}

export function verifyReplacementWorkflowHead(configPath: string, issue: number, repository: string, submission: Submission) {
  const route = resolveImplementationRoute(configPath, issue, loadConfig(configPath));
  if (route.repository !== repository) throw new VerbRefusal('Replacement head must belong to the assigned repository.');
  verifyWorkflowPull(route, issue, submission);
}

export function verifyWorkflowPull(route: ReturnType<typeof implementationRoute>, issue: number, { pr, head }: Submission, observed?: unknown) {
  const selected = pullSchema.safeParse(observed ?? readCandidatePull(route.repository, pr));
  if (!selected.success) throw new RejectedCandidate(`GitHub PR #${pr} must be open and ready for review with a valid head and base.`);
  const pull = selected.data;
  if (pull.number !== pr || pull.head.sha !== head || pull.head.ref !== route.branch || pull.base.ref !== route.base
    || [pull.head.repo, pull.base.repo].some(repo => repo.full_name.toLowerCase() !== route.repository.toLowerCase())
    || !closesIssue(pull.body, route.repository, issue)) {
    throw new RejectedCandidate(`Implementation submission does not match the current GitHub candidate and assigned issue. Check PR #${pr}, its head SHA, assigned branch, base and closing reference.`);
  }
  return pull.base.ref;
}
