import { promisify } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { cliCommand } from './cli-command.js';
import type { WorkflowThread } from './management-state.js';

const observation = z.object({
  run: z.object({ runId: z.string(), workflow: z.string(), parentRunId: z.string().nullable(), status: z.string().optional(), retired: z.boolean().optional(), detail: z.string().nullable().optional() }),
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

async function verifyManagementRunStatus(runId: string, workflow: string, allowed: string[], refusal: string) {
  const { run } = await show(runId);
  if (run.runId !== runId || run.workflow !== workflow || !allowed.includes(run.status ?? '')) {
    throw new VerbRefusal(refusal);
  }
}

export function verifyActiveManagementRun(runId: string, workflow: string) {
  const refusal = 'T3 did not confirm the selected active management workflow.';
  return namedWorkflow(runId, workflow, refusal).then(({ run }) => assertLive(run, refusal));
}

export function verifyTerminalManagementRun(runId: string, workflow: string) {
  return verifyManagementRunStatus(runId, workflow, ['completed', 'stopped', 'cancelled', 'skipped'],
    `Management workflow ${runId} must reach a terminal state before this SQLite upgrade.`);
}

export async function verifyTaskAgentReceipt(parentId: string, name: string, expected: WorkflowThread, briefing?: string) {
  return (await readTaskAgentReceipt(parentId, name, expected, briefing)).result;
}

export async function readTaskAgentReceipt(parentId: string, name: string, expected: WorkflowThread, briefing?: string) {
  const child = await taskRun(parentId);
  const result = verifyAgentAfterBriefing(child.steps, name, expected, briefing);
  return { runId: child.run.runId, result };
}

function assertLive(run: z.infer<typeof observation>['run'], refusal = 'T3 did not confirm an active workflow run.') {
  if (run.retired || !['running', 'waiting'].includes(run.status ?? '')) {
    throw new VerbRefusal(refusal);
  }
}

export async function verifyActiveTaskRun(parentId: string) {
  const { run } = await taskRun(parentId, true);
  assertLive(run);
}

export async function verifyRejectedAcceptance(parentId: string, publication: string) {
  const child = await taskRun(parentId);
  if (child.run.status !== 'stopped' || child.run.detail !== `Acceptance refused: ${publication}`) {
    throw new VerbRefusal('The original T3 task is not stopped at this published acceptance refusal.');
  }
}

export async function verifyAcceptanceRetryAgent(runId: string, expected: WorkflowThread) {
  const { steps } = await namedWorkflow(runId, 'i247-retry-acceptance', 'T3 did not confirm the recorded acceptance retry.');
  return verifyAgentAfterBriefing(steps, 'decision-acceptance', expected, 'briefing-acceptance');
}

async function taskRun(parentId: string, requireLiveParent = false) {
  const parent = await show(parentId);
  const childId = parent.steps.find(step => step.name === 'run-assigned-task/start' && step.kind === 'step' && step.status === 'completed')?.result;
  if (parent.run.runId !== parentId || parent.run.workflow !== 'i247-management' || typeof childId !== 'string' || !childId) {
    throw new VerbRefusal('T3 has no confirmed task run for this management workflow.');
  }
  if (requireLiveParent) assertLive(parent.run);
  const child = await show(childId);
  if (child.run.runId !== childId || !['i247-task', 'i247-task-implementation'].includes(child.run.workflow) || child.run.parentRunId !== parentId) {
    throw new VerbRefusal('T3 task run does not belong to the confirmed management workflow.');
  }
  return child;
}

export async function verifyManagementAgentReceipt(runId: string, name: string, expected: WorkflowThread, briefing?: string) {
  const { steps } = await namedWorkflow(runId, 'i247-management', 'T3 did not confirm the management workflow.');
  return verifyAgentAfterBriefing(steps, name, expected, briefing);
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

const pausedDecision = /^(record-(review|acceptance)(?:-[1-9]\d*)?): .*Live writes require a verified release;/;

export async function readDecisionRecovery(parentId: string) {
  const child = await taskRun(parentId, true);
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
  return { run: child.run.runId, step, thread, result: decision.result };
}

const recordedPublication = z.object({ approved: z.boolean(), publication: z.url() });

export async function readRecoveredDecision(parentId: string, expected: { run: string; step: string }) {
  const child = await taskRun(parentId);
  if (child.run.runId !== expected.run) throw new VerbRefusal('The confirmed T3 task changed during decision recovery.');
  const completed = child.steps.find(entry => entry.name === expected.step && entry.kind === 'step' && entry.status === 'completed');
  if (completed) return recordedPublication.parse(completed.result);
  if (child.run.retired || !['running', 'waiting'].includes(child.run.status ?? '')) {
    throw new VerbRefusal('T3 did not complete the resumed decision checkpoint.');
  }
}
