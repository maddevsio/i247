import { reviewBeforeCi } from '../config/workflow.js';
import { queueCapacity } from '../runtime/management-queue-scope.js';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { notifyWorkflowEvent } from '../notifications/workflow-notification.js';
import { z } from 'zod';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { githubNumberSchema } from '../model/github-number.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { closesIssue } from '../github/repository-alias.js';
import { github } from '../pr/pr-observation.js';
import { assertManagementRunning, bindWorkflowImplementer, managementKey, readWorkflowTaskState, recordWorkflowCandidate, requireWorkflowRework, type WorkflowAssignment, type WorkflowCandidate } from '../runtime/management-state.js';
import { readTaskAgentReceipt, verifyTaskAgentReceipt } from '../runtime/workflow-receipts.js';
import { assignWorkflowTask, assertCurrentWorkflowScope } from './workflow-task-admission.js';

import { workflowRole } from '../runtime/workflow-role.js';

const defaultBranch = z.object({ default_branch: z.string().min(1) });
const briefing = z.object({ briefingRead: z.boolean() });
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
  return { project: t3Project(config)!, role, repository, base, reviewBeforeCi: reviewBeforeCi(config), reworkLimit: installation.reworkLimit ?? defaultReworkLimit, branch: `i247/issue-${issue}`,
    model: { instanceId: profile.provider, model: profile.model } };
}


export async function bindImplementation(configPath: string, assignment: WorkflowAssignment, receipt: Thread) {
  const { config, thread } = worker(configPath, receipt);
  const confirmed = await readTaskAgentReceipt(assignment.run, 'open-implementer', thread);
  if (!briefing.parse(confirmed.result).briefingRead) throw new VerbRefusal('Implementer briefing was not confirmed.');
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

export async function submitImplementation(configPath: string, assignment: WorkflowAssignment, receipt: Thread, submission: Submission, rework?: { attempt: number; previous: WorkflowCandidate }, step = rework ? `rework-implementation-${rework.attempt}` : 'implement-approved-issue') {
  const { config, thread } = worker(configPath, receipt);
  const receiptValue = submissionSchema.parse(await verifyTaskAgentReceipt(assignment.run, step, thread, 'open-implementer'));
  if (receiptValue.pr !== submission.pr || receiptValue.head !== submission.head) {
    throw new VerbRefusal('Implementation submission differs from the verified T3 step result.');
  }
  const route = resolveImplementationRoute(configPath, assignment.issue, config);
  assertCurrentWorkflowScope(await assignWorkflowTask(configPath, assignment.issue, true), assignment, 'implementation submission');
  verifyWorkflowPull(route, assignment.issue, submission);
  return recordWorkflowCandidate(config, managementKey(configPath), assignment, thread,
    { repository: route.repository, pr: submission.pr, head: submission.head }, rework?.previous);
}

/** Validate the assigned GitHub route against the current pull request snapshot. */
export function verifyWorkflowPull(route: ReturnType<typeof implementationRoute>, issue: number, { pr, head }: Submission, observed?: unknown) {
  const pull = pullSchema.parse(observed ?? github(`repos/${route.repository}/pulls/${pr}`));
  if (pull.number !== pr || pull.head.sha !== head || pull.head.ref !== route.branch || pull.base.ref !== route.base
    || [pull.head.repo, pull.base.repo].some(repo => repo.full_name.toLowerCase() !== route.repository.toLowerCase())
    || !closesIssue(pull.body, route.repository, issue)) {
    throw new VerbRefusal('Implementation submission does not match the current GitHub candidate and assigned issue.');
  }
  return pull.base.ref;
}
