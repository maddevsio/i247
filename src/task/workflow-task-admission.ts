import { setTimeout as delay } from 'node:timers/promises';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { managementIntervals } from '../runtime/management-intervals.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requirementsText } from '../cli/markdown-source.js';
import type { FactoryConfig } from '../config/config.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/config-file.js';
import { TaskAdmissionBlocked, VerbRefusal } from '../model/verb-refusal.js';
import { supervisorOutcome } from '../notifications/workflow-event.js';
import { notifyWorkflowEvent } from '../notifications/workflow-notification.js';
import { github } from '../pr/pr-observation.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { requireReadyTask } from '../task/task-state.js';
import { ManagementLaunchReceiptPending, assignmentRun, currentManagementRun, managementKey, readManagement, recordWorkflowAssignment, requireWorkflowSelection } from '../runtime/management-state.js';

import { verifyManagementAgentReceipt } from '../runtime/workflow-receipts.js';

import { workflowRole } from '../runtime/workflow-role.js';

const issueSchema = z.object({
  number: z.int().positive(), state: z.enum(['open', 'closed']), body: z.string(),
  html_url: z.url(), labels: z.array(z.object({ name: z.string() })), pull_request: z.unknown().optional(),
});

const decision = z.object({ issue: z.int().positive() });

function selected(configPath: string, issue: number) {
  const config = loadConfig(configPath);
  const contract = config.githubReadiness;
  if (!contract || config.t3?.management?.params.issue !== issue) {
    throw new VerbRefusal('Workflow issue is not selected by this installation.');
  }
  return { config, contract, key: managementKey(configPath) };
}

const supervisorResult = z.object({ outcome: supervisorOutcome });

export async function notifySupervisorResult(configPath: string, run: string, issue: number, receipt: { threadId: string; environment?: string }) {
  const { config, key } = selected(configPath, issue);
  const environment = t3Environment(config)!;
  if ((receipt.environment && receipt.environment !== environment) || await currentManagementRun(config, key) !== run) {
    throw new VerbRefusal('Notification does not match the admitted supervisor run and issue.');
  }
  const thread = { threadId: receipt.threadId, environment };
  authorize(config, { role: config.topology.entrypoint, sessionId: thread.threadId }, 'supervision.read');
  const { outcome } = supervisorResult.parse(await verifyManagementAgentReceipt(run, 'supervisor-scope', thread, 'supervisor-briefing'));
  return notifyWorkflowEvent(config, configPath, { type: 'supervisor-result', payload: { issue, outcome } }, [run, String(issue)], run);
}

export async function observeWorkflowClaim(configPath: string, issue: number, receipt: { threadId: string; environment?: string }) {
  try {
    return { assignment: await claimWorkflowTask(configPath, issue, receipt), blocked: null };
  } catch (error) {
    if (!(error instanceof TaskAdmissionBlocked)) throw error;
    return { assignment: null, blocked: error.message };
  }
}

export async function assignWorkflowTask(configPath: string, issue: number) {
  const { config, contract, key } = selected(configPath, issue);
  await requireWorkflowSelection(config, key, issue);
  return recordWorkflowAssignment(config, key, issue, () => observeScope(config, contract, issue));
}

export async function claimWorkflowTask(configPath: string, issue: number, receipt: { threadId: string; environment?: string }) {
  const { config, contract, key } = selected(configPath, issue);
  const environment = t3Environment(config)!;
  if (receipt.environment && receipt.environment !== environment) throw new VerbRefusal('Coordinator receipt belongs to another environment.');
  const thread = { threadId: receipt.threadId, environment };
  authorize(config, { role: workflowRole(config, 'task.assign'), sessionId: thread.threadId }, 'task.assign');
  const run = await currentManagementRun(config, key);
  const choice = decision.parse(await verifyManagementAgentReceipt(run, 'coordinator-assignment', thread, 'coordinator-briefing'));
  if (choice.issue !== issue) throw new VerbRefusal('Coordinator did not select the owner-approved workflow issue.');
  return recordWorkflowAssignment(config, key, issue, () => observeScope(config, contract, issue), { ...thread, run });
}


const launchReceiptTimeoutMs = 30_000;
const launchReceiptPollMs = 250;

async function waitForManagementLaunch(config: FactoryConfig, configPath: string) {
  const key = managementKey(configPath);
  const deadline = performance.now() + launchReceiptTimeoutMs;
  for (;;) {
    try {
      const run = readManagement(config, configPath, database => assignmentRun(database, key));
      if (run === null) throw new ManagementLaunchReceiptPending();
      return run;
    } catch (error) {
      const remaining = deadline - performance.now();
      if (remaining <= 0 || !(error instanceof ManagementLaunchReceiptPending || isSqliteBusy(error))) throw error;
      await delay(Math.min(launchReceiptPollMs, remaining));
    }
  }
}

// SQLite read connections have no busy timeout. Yield before retrying a held lock.
function isSqliteBusy(error: unknown) {
  const sqliteBusy = 5;
  return error instanceof Error && 'errcode' in error && error.errcode === sqliteBusy;
}

export async function managementRoute(configPath: string) {
  const config = loadConfig(configPath);
  const project = t3Project(config);
  const repository = config.githubReadiness?.repository;
  if (!project || !repository) throw new VerbRefusal('Management workflow requires a T3 project and a GitHub repository.');
  const run = await waitForManagementLaunch(config, configPath);
  const supervisor = config.topology.entrypoint;
  if (!config.roles[supervisor].permissions.includes('supervision.read')) throw new VerbRefusal('The workflow entrypoint must have supervision.read.');
  const route = (role: string) => {
    const profile = config.profiles[config.roles[role].profile];
    return { role, model: { instanceId: profile.provider, model: profile.model } };
  };
  const coordinator = workflowRole(config, 'task.assign');
  const intervals = managementIntervals(config);
  if (intervals && supervisor === coordinator) throw new VerbRefusal('Continuous observation requires distinct supervisor and coordinator roles.');
  return { project, repository, run, intervals, supervisor: route(supervisor), coordinator: route(coordinator) };
}

function observeScope(config: FactoryConfig, contract: NonNullable<FactoryConfig['githubReadiness']>, issue: number) {
  const task = issueSchema.parse(github(`repos/${contract.repository}/issues/${issue}`));
  const driver = taskFieldsDriver(config);
  driver.assertIdentity(contract.repository, issue, { number: task.number, url: task.html_url });
  if (task.state !== 'open' || task.pull_request !== undefined) throw new TaskAdmissionBlocked('Only an open GitHub issue may be assigned.');
  requireReadyTask(task.labels.map(label => label.name), config.policy);
  if (readStoredBodyState(task.body, task.html_url)?.assignment?.active) {
    throw new TaskAdmissionBlocked('The GitHub issue already has an active assignment.');
  }
  driver.requireDependencies(driver.readIssue(contract.repository, issue));
  return createHash('sha256').update(requirementsText(task.body, contract.taskSections)).digest('hex');
}

type ApprovedAssignment = Awaited<ReturnType<typeof assignWorkflowTask>>;

export function assertCurrentWorkflowScope(current: ApprovedAssignment, assignment: ApprovedAssignment, operation: string) {
  if (current.run !== assignment.run || current.requirements !== assignment.requirements) {
    throw new VerbRefusal(`Approved requirements changed before ${operation}.`);
  }
}
