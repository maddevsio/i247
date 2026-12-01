import { activeQueuedRecheck, readT3WorkflowSteps } from './t3-workflow-steps.js';
import { workflowTaskParent } from './management-queue-scope.js';
import { promisify } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { cliCommand } from './cli-command.js';
import type { WorkflowThread } from './management-state.js';

const runSchema = z.object({
  runId: z.string(), workflow: z.string(), parentRunId: z.string().nullable(),
  status: z.string().optional(), retired: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(), detail: z.string().nullable().optional(),
});
const observation = z.object({
  run: runSchema,
  steps: z.array(z.object({
    name: z.string(), kind: z.string(), status: z.string(), result: z.unknown(),
    threadId: z.string().nullable(), environmentId: z.string().nullable(),
  })),
});
const briefingSchema = z.object({ briefingRead: z.literal(true) });

async function show(run: string) {
  const [command, ...prefix] = cliCommand(['t3']);
  const { execFile } = await import('node:child_process');
  const result = await promisify(execFile)(command, [...prefix, 'workflow', 'show', '--json', run], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1048576,
  });
  return observation.parse(JSON.parse(result.stdout));
}

function requireManagementRunStatus(run: unknown, workflow: string, allowed: string[], refusal: string) {
  const parsed = runSchema.safeParse(run);
  if (!parsed.success || parsed.data.workflow !== workflow || !allowed.includes(String(parsed.data.status))) {
    throw new VerbRefusal(refusal);
  }
}

export async function verifyActiveManagementRun(runId: string, workflow: string) {
  const { run } = readT3WorkflowSteps(runId, []);
  const refusal = 'T3 did not confirm the selected active management workflow.';
  requireManagementRunStatus(run, workflow, ['running', 'waiting'], refusal);
  assertLive(runSchema.parse(run), refusal);
}

export async function verifyTerminalManagementRun(runId: string, workflow: string) {
  const { run } = readT3WorkflowSteps(runId, []);
  requireManagementRunStatus(run, workflow, ['completed', 'stopped', 'cancelled', 'skipped'],
    `Management workflow ${runId} must reach a terminal state before this SQLite upgrade.`);
}

export async function verifyTaskAgentReceipt(parentId: string, name: string, expected: WorkflowThread, briefing?: string, recheck?: number) {
  return (await readTaskAgentReceipt(parentId, name, expected, briefing, recheck)).result;
}

export async function readTaskAgentReceipt(parentId: string, name: string, expected: WorkflowThread, briefing?: string, recheck?: number) {
  const child = await taskRun(parentId, briefing ? [name, briefing] : [name], recheck);
  const result = verifyAgentAfterBriefing(child.steps, name, expected, briefing);
  return { runId: child.run.runId, result };
}

function assertLive(run: z.infer<typeof observation>['run'], refusal = 'T3 did not confirm an active workflow run.') {
  if (run.retired || !['running', 'waiting'].includes(run.status ?? '')) {
    throw new VerbRefusal(refusal);
  }
}

export async function verifyActiveTaskRun(task: string, recheck?: number) {
  const { run } = await taskRun(task, [], recheck, true);
  assertLive(run);
}

export async function verifyRejectedAcceptance(parentId: string, publication: string) {
  const child = await taskRun(parentId, []);
  if (child.run.status !== 'stopped' || child.run.detail !== `Acceptance refused: ${publication}`) {
    throw new VerbRefusal('The original T3 task is not stopped at this published acceptance refusal.');
  }
}

export async function verifyAcceptanceRetryAgent(runId: string, expected: WorkflowThread) {
  const { steps } = await namedWorkflow(runId, 'i247-retry-acceptance', 'T3 did not confirm the recorded acceptance retry.');
  return verifyAgentAfterBriefing(steps, 'decision-acceptance', expected, 'briefing-acceptance');
}

function taskInvocation(taskId: string, recheck?: number) {
  const { parent, issue } = workflowTaskParent(taskId);
  const invocation = recheck ? `run-queued-recheck-${issue}-${recheck}` : `run-queued-task-${issue}`;
  const start = issue === null ? 'run-assigned-task/start' : `${invocation}/start`;
  return { parent, start, targeted: issue !== null };
}

type WorkflowObservation = z.infer<typeof observation>;

function confirmedChild(parent: WorkflowObservation, parentId: string, start: string) {
  const child = parent.steps.find(step => step.name === start && step.kind === 'step' && step.status === 'completed')?.result;
  if (parent.run.runId !== parentId || parent.run.workflow !== 'i247-management' || typeof child !== 'string' || !child) {
    throw new VerbRefusal('T3 has no confirmed task run for this management workflow.');
  }
  return child;
}

function confirmChildIdentity(child: WorkflowObservation, childId: string, parentId: string) {
  if (child.run.runId !== childId || !['i247-task', 'i247-task-implementation'].includes(child.run.workflow) || child.run.parentRunId !== parentId) {
    throw new VerbRefusal('T3 task run does not belong to the confirmed management workflow.');
  }
}

async function taskRun(taskId: string, names: readonly string[] | null, recheck?: number, requireLiveParent: boolean | 'allow-paused' = false) {
  const { parent: parentId, start, targeted } = taskInvocation(taskId, recheck);
  const parent = targeted ? observation.parse(readT3WorkflowSteps(parentId, [start])) : await show(parentId);
  const childId = confirmedChild(parent, parentId, start);
  if (requireLiveParent && !(requireLiveParent === 'allow-paused' && parent.run.status === 'paused' && !parent.run.retired)) assertLive(parent.run);
  const child = targeted && names !== null ? observation.parse(readT3WorkflowSteps(childId, names)) : await show(childId);
  confirmChildIdentity(child, childId, parentId);
  return child;
}

/** Read the scoped active child synchronously while the dispatch writer lock is held. */
export function activeDispatchTask(taskId: string) {
  const { parent, issue } = workflowTaskParent(taskId);
  const recheck = issue === null ? undefined : activeQueuedRecheck(parent, issue);
  const { start } = taskInvocation(taskId, recheck);
  const management = observation.parse(readT3WorkflowSteps(parent, [start]));
  const childId = confirmedChild(management, parent, start);
  assertLive(management.run);
  const child = observation.parse(readT3WorkflowSteps(childId, []));
  confirmChildIdentity(child, childId, parent);
  assertLive(child.run);
  return childId;
}

export async function verifyManagementAgentReceipt(runId: string, name: string, expected: WorkflowThread, briefing?: string) {
  const { steps } = await namedWorkflow(runId, 'i247-management', 'T3 did not confirm the management workflow.');
  return verifyAgentAfterBriefing(steps, name, expected, briefing);
}

export function verifyManagementQueueCoordinator(runId: string, expected: WorkflowThread, selection: string) {
  const name = 'coordinator-briefing';
  const { run, steps } = observation.parse(readT3WorkflowSteps(runId, [name, selection]));
  if (run.runId !== runId || run.workflow !== 'i247-management') throw new VerbRefusal('T3 did not confirm the management workflow.');
  return verifyAgentAfterBriefing(steps, selection, expected, name);
}

async function namedWorkflow(runId: string, workflow: string, refusal: string) {
  const receipt = await show(runId);
  if (receipt.run.runId !== runId || receipt.run.workflow !== workflow) throw new VerbRefusal(refusal);
  return receipt;
}

function verifyAgentAfterBriefing(steps: z.infer<typeof observation>['steps'], name: string, expected: WorkflowThread, briefing?: string) {
  if (briefing && !briefingSchema.safeParse(verifyAgent(steps, briefing, expected)).success) {
    throw new VerbRefusal('The assigned agent did not confirm reading the briefing.');
  }
  return verifyAgent(steps, name, expected);
}

function verifyAgent(steps: z.infer<typeof observation>['steps'], name: string, expected: WorkflowThread) {
  const step = steps.find(entry => entry.name === name && entry.kind === 'agent' && entry.status === 'completed');
  if (step?.threadId !== expected.threadId || step.environmentId !== null && step.environmentId !== expected.environment) {
    throw new VerbRefusal('T3 did not confirm the assigned agent receipt for this task step.');
  }
  return step.result;
}

const noPrSubmission = z.object({ pr: z.literal(0) });

/** Identify the original no-PR submission without changing the paused run. */
export async function readImplementationRecovery(taskId: string, expected: WorkflowThread) {
  const checkpoint = 'record-candidate-0';
  const implementation = 'implement-approved-issue';
  const briefing = 'open-implementer';
  const child = await taskRun(taskId, [checkpoint, implementation, briefing], undefined, 'allow-paused');
  const failed = child.steps.some(step => step.name === checkpoint && step.kind === 'step' && step.status === 'failed');
  if (child.run.retired || child.run.status !== 'paused' || !failed || !child.run.detail?.startsWith(`${checkpoint}:`)) {
    throw new VerbRefusal('T3 has no paused initial candidate checkpoint for this assignment.');
  }
  const submission = verifyAgentAfterBriefing(child.steps, implementation, expected, briefing);
  if (!noPrSubmission.safeParse(submission).success) {
    throw new VerbRefusal('The paused candidate checkpoint did not receive a no-PR receipt from the bound implementer.');
  }
  return { run: child.run.runId, checkpoint };
}

export async function verifyImplementationRecoveryAgent(run: string, expected: WorkflowThread) {
  const { steps } = await namedWorkflow(run, 'i247-recover-implementation', 'T3 did not confirm the implementation recovery run.');
  return verifyAgent(steps, 'implement-refreshed-issue', expected);
}

const recoveryPurpose = z.enum(['review', 'acceptance']);
const pausedDecision = /^(record-(review|acceptance)(?:-[1-9]\d*)?): .*Live writes require a verified release;/;

export async function readDecisionRecovery(taskId: string) {
  const child = await taskRun(taskId, null, undefined, true);
  const paused = pausedDecision.exec(child.run.detail ?? '');
  const failed = child.steps.find(step => step.name === paused?.[1] && step.kind === 'step' && step.status === 'failed');
  if (child.run.retired || child.run.status !== 'paused' || !paused || !failed) {
    throw new VerbRefusal('T3 has no paused decision checkpoint refused by the runtime writer guard.');
  }
  const step = failed.name;
  const suffix = step.slice('record-'.length);
  const briefing = child.steps.find(entry => entry.name === `briefing-${suffix}` && entry.kind === 'agent' && entry.status === 'completed');
  if (!briefing?.threadId || !briefingSchema.safeParse(briefing.result).success) {
    throw new VerbRefusal('T3 has no confirmed briefing for the paused decision thread.');
  }
  const thread = { threadId: briefing.threadId, environment: briefing.environmentId };
  const decision = child.steps.find(entry => entry.name === `decision-${suffix}` && entry.kind === 'agent' && entry.status === 'completed');
  if (decision?.threadId !== thread.threadId || decision.environmentId !== thread.environment) {
    throw new VerbRefusal('T3 did not confirm the paused decision receipt on the briefed thread.');
  }
  return { run: child.run.runId, step, purpose: recoveryPurpose.parse(paused[2]), thread, result: decision.result };
}
