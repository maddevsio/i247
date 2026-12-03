import { labelsTypeProblem } from '../task-fields/type-diagnostic.js';
import { labelsDependenciesClosed } from '../task-fields/labels-read.js';
import { runWorkflowCheck } from '../runtime/workflow-check-process.js';
import { queueCapacity } from '../runtime/management-queue-scope.js';
import { finishQueueAssignment, queuedCheckpoint, recordQueueAssignment } from '../runtime/management-queue-state.js';
import type { WorkflowAssignment, WorkflowThread } from '../runtime/management-state.js';
import { observeReadyWork } from '../sensors/flow-ready.js';
import { setTimeout as delay } from 'node:timers/promises';
import { t3Environment, t3Project } from '../config/t3-selectors.js';
import { managementIntervals } from '../runtime/management-intervals.js';
import { z } from 'zod';
import { requireIntakeApproval, requireScopeChangeApproval } from './intake-approval.js';
import type { FactoryConfig } from '../config/config.js';
import { authorize } from '../config/authorization.js';
import { loadConfig } from '../config/file.js';
import { TaskAdmissionBlocked, VerbRefusal } from '../model/verb-refusal.js';
import { supervisorOutcome } from '../notifications/workflow-event.js';
import { notifyWorkflowEvent } from '../notifications/workflow-notification.js';
import { github } from '../pr/observation.js';
import { requirements } from '../publication/github-requirements.js';
import { readStoredBodyState } from '../publication/github-body.js';
import { taskFieldsDriver } from '../task-fields/driver.js';
import { queueAdmissionLabels, requireReadyTask } from '../task/state.js';
import { ManagementLaunchReceiptPending, assignmentRun, currentManagementRun, managementKey, managementStopped, readManagement, recordWorkflowAssignment, requireWorkflowSelection } from '../runtime/management-state.js';

import { verifyManagementAgentReceipt, verifyManagementQueueCoordinator } from '../runtime/workflow-receipts.js';

import { deliveryStages, readWorkflow } from '../config/workflow.js';
import { workflowRole } from '../runtime/workflow-role.js';
export { resumeQueueCandidates, saveQueueCandidateOnStop, retainInterruptedQueueTask } from '../runtime/saved-queue-candidate.js';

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

export class WorkflowRequirementsChanged extends VerbRefusal {}

export async function assignWorkflowTask(configPath: string, issue: number, finalizing = false) {
  const config = loadConfig(configPath);
  const queued = Boolean(queueCapacity(config));
  if (!queued && !finalizing) {
    const { contract, key } = selected(configPath, issue);
    await requireWorkflowSelection(config, key, issue);
    return recordWorkflowAssignment(config, key, issue, () => observeScope(config, contract, issue));
  }
  const assignment = await requireWorkflowSelection(config, managementKey(configPath), issue, finalizing);
  if (!config.githubReadiness || observeScope(config, config.githubReadiness, issue, queued, true) !== assignment.requirements) {
    throw new WorkflowRequirementsChanged('The assigned issue or its approved requirements changed.');
  }
  return assignment;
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
      const run = readManagement(config, configPath, database => {
        if (database.prepare('SELECT restart_key FROM management_stop WHERE id = 1').get()?.restart_key) {
          throw new ManagementLaunchReceiptPending();
        }
        return assignmentRun(database, key);
      });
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
  const management = config.workflow?.management;
  const declarative = management ? {
    delivery: { ...route(workflowRole(config, 'delivery.execute')), stage: deliveryStages(readWorkflow(config, config)!)[0].id, projectMerge: config.delivery.freshness === 'head-contains-base' },
    blocker: route(management.escalations.taskBlocked),
  } : undefined;
  return { project, repository, run, intervals, supervisor: route(supervisor), coordinator: route(coordinator), ...(declarative ? { declarative } : {}) };
}

export function approvedWorkflowRequirements(config: FactoryConfig, issue: number, current: string) {
  const contract = config.githubReadiness;
  if (!contract) throw new VerbRefusal('Workflow issue requires a configured GitHub repository.');
  return observeScope(config, contract, issue, false, current);
}

function observeScope(config: FactoryConfig, contract: NonNullable<FactoryConfig['githubReadiness']>, issue: number, queued = false, assigned: boolean | string = false) {
  const task = issueSchema.parse(github(`repos/${contract.repository}/issues/${issue}`));
  const driver = taskFieldsDriver(config);
  driver.assertIdentity(contract.repository, issue, { number: task.number, url: task.html_url });
  if (task.state !== 'open' || task.pull_request !== undefined) throw new TaskAdmissionBlocked('Only an open GitHub issue may be assigned.');
  const labels = task.labels.map(label => label.name);
  if (assigned !== true) requireReadyTask(queued ? queueAdmissionLabels(labels, config.policy) : labels, config.policy);
  if (readStoredBodyState(task.body, task.html_url)?.assignment?.active) {
    throw new TaskAdmissionBlocked('The GitHub issue already has an active assignment.');
  }
  const label = config.policy.taskReadyLabel;
  let scope: string;
  if (typeof assigned === 'string') scope = requireScopeChangeApproval(contract, task, label, assigned);
  else scope = assigned ? requirements(task.body, contract.taskSections).hash : requireIntakeApproval(contract, task, label);
  if (config.tasks.driver === 'labels') requireLabelsScope(contract.repository, task);
  else driver.requireDependencies(driver.readIssue(contract.repository, issue));
  return scope;
}

function requireLabelsScope(repository: string, task: z.infer<typeof issueSchema>) {
  const problem = labelsTypeProblem(task.labels.map(label => label.name));
  if (problem) throw new TaskAdmissionBlocked(problem);
  let ready;
  try {
    ready = labelsDependenciesClosed(repository, task.body, task.html_url);
  } catch {
    throw new TaskAdmissionBlocked('Labels dependencies could not be verified.');
  }
  if (!ready) throw new TaskAdmissionBlocked('Labels dependencies are open.');
}

type ApprovedAssignment = Awaited<ReturnType<typeof assignWorkflowTask>>;

/** GitHub can close the issue as part of a project-owned merge. Recheck scope without requiring open admission. */
export function requireMergedWorkflowScope(config: FactoryConfig, assignment: WorkflowAssignment) {
  const contract = config.githubReadiness!;
  const task = issueSchema.parse(github(`repos/${contract.repository}/issues/${assignment.issue}`));
  taskFieldsDriver(config).assertIdentity(contract.repository, assignment.issue, { number: task.number, url: task.html_url });
  if (task.pull_request !== undefined || requirements(task.body, contract.taskSections).hash !== assignment.requirements) {
    throw new WorkflowRequirementsChanged('The assigned issue or its approved requirements changed.');
  }
}

export function assertCurrentWorkflowScope(current: ApprovedAssignment, assignment: ApprovedAssignment, operation: string) {
  if (current.run !== assignment.run || current.requirements !== assignment.requirements) {
    throw new WorkflowRequirementsChanged(`Approved requirements changed before ${operation}.`);
  }
}

export function managementQueueCapacity(path: string) {
  return queueCapacity(loadConfig(path));
}

function readQueueScope(config: FactoryConfig, path: string, parent: string) {
  return readManagement(config, path, database => {
    if (managementStopped(database)) return null;
    if (assignmentRun(database, managementKey(path)) !== parent) throw new VerbRefusal('Queue observation belongs to another management run.');
    const rows = database.prepare(`
      SELECT a.issue, CASE WHEN q.parent = ? THEN q.finished ELSE 1 END AS finished
      FROM workflow_assignment a LEFT JOIN workflow_queue_task q ON q.run = a.run
    `).all(parent);
    return {
      assigned: new Set(rows.map(row => Number(row.issue))),
      active: new Set(rows.filter(row => row.finished === 0).map(row => Number(row.issue))),
    };
  });
}

function queueCursor(value: string | null) {
  const waiting = value?.startsWith('waiting:') ?? false;
  return { waiting, cursor: waiting ? value!.slice('waiting:'.length) || null : value };
}

function nextQueuePage(page: NonNullable<ReturnType<typeof observeReadyWork>>, cursor: string | null, waiting: boolean) {
  if (page.complete) return waiting ? null : 'waiting:';
  if (!page.cursor || cursor === page.cursor) return null;
  return waiting ? `waiting:${page.cursor}` : page.cursor;
}

function queueRequirements(config: FactoryConfig, contract: NonNullable<FactoryConfig['githubReadiness']>, issue: number) {
  try {
    return observeScope(config, contract, issue, true);
  } catch (error) {
    if (!(error instanceof TaskAdmissionBlocked)) throw error;
    return null;
  }
}

function queueCoordinator(config: FactoryConfig, receipt: { threadId: string; environment?: string }): WorkflowThread {
  const environment = t3Environment(config);
  if (!environment || (receipt.environment && receipt.environment !== environment)) throw new VerbRefusal('Coordinator receipt belongs to another environment.');
  const coordinator = { threadId: receipt.threadId, environment };
  authorize(config, { role: workflowRole(config, 'task.assign'), sessionId: coordinator.threadId }, 'task.assign');

  return coordinator;
}

export async function releaseManagementQueueSlot(path: string, assignment: WorkflowAssignment, delivered = false) {
  const config = loadConfig(path);
  const key = managementKey(path);
  if (delivered) return finishQueueAssignment(config, key, assignment, true);
  const current = await requireWorkflowSelection(config, key, assignment.issue);
  if (current.run !== assignment.run) throw new VerbRefusal('Queue release requires the current task run.');
  return finishQueueAssignment(config, key, current);
}

type QueueObservation = {
  triage: readonly number[] | undefined;
  unverified?: readonly number[];
  skipped?: readonly { issue: number; reason: string }[];
  stopped: boolean; candidates: readonly number[]; slots: number | null; cursor: string | null;
};

export async function observeManagementQueue(path: string, parent: string, pageCursor: string | null, signal?: AbortSignal): Promise<QueueObservation> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'observeManagementQueue', [path, parent, pageCursor], signal);
  const config = loadConfig(path);
  const ceiling = queueCapacity(config);
  if (!ceiling) throw new VerbRefusal('Configure tasks.maxActive for the approved queue.');
  const scope = readQueueScope(config, path, parent);
  const empty = { stopped: !scope, candidates: [], slots: null, cursor: null, triage: undefined };
  if (!scope) return empty;
  if (scope.active.size >= ceiling) return { ...empty, slots: 0 };
  const { cursor, waiting } = queueCursor(pageCursor);
  const page = observeReadyWork(config, scope.active, { cursor, waiting, queue: true });
  if (!page) return empty;
  const slots = Math.max(0, ceiling - new Set([...scope.active, ...page.external]).size);
  const candidates = page.states.filter(([issue, ready]) => ready === true && !scope.assigned.has(issue)).map(([issue]) => issue);
  return { stopped: false, candidates: slots ? candidates : [], slots, cursor: slots ? nextQueuePage(page, cursor, waiting) : null, triage: page.triage, ...(page.skipped && { skipped: page.skipped }), ...(page.unverified && { unverified: page.unverified }) };
}

type QueueSelection = {
  parent: string; step: string; coordinator: { threadId: string; environment?: string }; candidates: readonly number[]; slots: number; issue: number;
};
const selections = z.object({ issues: z.array(z.int().positive()) });

export async function admitManagementQueueIssue(path: string, input: QueueSelection, signal?: AbortSignal): Promise<WorkflowAssignment | null> {
  if (signal) return runWorkflowCheck(new URL(import.meta.url), 'admitManagementQueueIssue', [path, input], signal);
  const config = loadConfig(path);
  const contract = config.githubReadiness;
  if (!contract || !queueCapacity(config)) throw new VerbRefusal('Configure GitHub readiness and tasks.maxActive for the approved queue.');
  const coordinator = queueCoordinator(config, input.coordinator);
  const { parent, step } = input;
  if (!/^queue-[1-9][0-9]*-select$/.test(step)) throw new VerbRefusal('Invalid queue selection checkpoint.');
  const { issues } = selections.parse(verifyManagementQueueCoordinator(parent, coordinator, step));
  if (issues.length > input.slots || new Set(issues).size !== issues.length || issues.some(issue => !input.candidates.includes(issue))) return null;
  const { issue } = input;
  if (!issues.includes(issue)) return null;
  const work = { parent, checkpoint: `${step}-${issue}`, coordinator, issue };
  return recordQueueAssignment(config, managementKey(path), work, active => {
    const page = observeReadyWork(config, active, { cursor: null, waiting: false, queue: true });
    if (!page) return null;
    const requirements = queueRequirements(config, contract, issue);
    return requirements ? { requirements, external: page.external } : null;
  });
}

/** The subprocess may exit after committing. Recover only the exact admission checkpoint. */
export function recoverManagementQueueIssue(path: string, input: Pick<QueueSelection, 'parent' | 'step' | 'issue'>) {
  const config = loadConfig(path);
  return readManagement(config, path, database => queuedCheckpoint(database, input.parent, `${input.step}-${input.issue}`));
}
