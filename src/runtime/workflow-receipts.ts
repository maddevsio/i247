import { readT3WorkflowSteps } from './t3-workflow-steps.js';
import { workflowTaskParent } from './management-queue-scope.js';
import { promisify } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { cliCommand } from './cli-command.js';
import type { WorkflowThread } from './management-state.js';

const runSchema = z.object({
  runId: z.string(), workflow: z.string(), parentRunId: z.string().nullable(),
  status: z.string().optional(), detail: z.string().nullable().optional(),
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

function requireManagementRunStatus(run: unknown, runId: string, workflow: string, allowed: string[], refusal: string) {
  const parsed = runSchema.safeParse(run);
  if (!parsed.success || parsed.data.runId !== runId || parsed.data.workflow !== workflow || !allowed.includes(parsed.data.status ?? '')) {
    throw new VerbRefusal(refusal);
  }
}

export async function verifyActiveManagementRun(runId: string, workflow: string) {
  const { run } = readT3WorkflowSteps(runId, []);
  requireManagementRunStatus(run, runId, workflow, ['running', 'waiting'], 'T3 did not confirm the selected active management workflow.');
}

export async function verifyTerminalManagementRun(runId: string, workflow: string) {
  const { run } = await show(runId);
  requireManagementRunStatus(run, runId, workflow, ['completed', 'stopped', 'cancelled', 'skipped'],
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

async function taskRun(taskId: string, names: readonly string[], recheck?: number) {
  const { parent: parentId, issue } = workflowTaskParent(taskId);
  const invocation = recheck ? `run-queued-recheck-${issue}-${recheck}` : `run-queued-task-${issue}`;
  const start = issue === null ? 'run-assigned-task/start' : `${invocation}/start`;
  const targeted = issue !== null;
  const parent = targeted ? observation.parse(readT3WorkflowSteps(parentId, [start])) : await show(parentId);
  const childId = parent.steps.find(step => step.name === start && step.kind === 'step' && step.status === 'completed')?.result;
  if (parent.run.runId !== parentId || parent.run.workflow !== 'i247-management' || typeof childId !== 'string' || !childId) {
    throw new VerbRefusal('T3 has no confirmed task run for this management workflow.');
  }
  const child = targeted ? observation.parse(readT3WorkflowSteps(childId, names)) : await show(childId);
  if (child.run.runId !== childId || !['i247-task', 'i247-task-implementation'].includes(child.run.workflow) || child.run.parentRunId !== parentId) {
    throw new VerbRefusal('T3 task run does not belong to the confirmed management workflow.');
  }
  return child;
}

export async function verifyManagementAgentReceipt(runId: string, name: string, expected: WorkflowThread, briefing?: string) {
  const { steps } = await namedWorkflow(runId, 'i247-management', 'T3 did not confirm the management workflow.');
  return verifyAgentAfterBriefing(steps, name, expected, briefing);
}

export function verifyManagementQueueCoordinator(runId: string, expected: WorkflowThread) {
  const name = 'coordinator-briefing';
  const { run, steps } = observation.parse(readT3WorkflowSteps(runId, [name]));
  if (run.runId !== runId || run.workflow !== 'i247-management') throw new VerbRefusal('T3 did not confirm the management workflow.');
  return verifyAgent(steps, name, expected);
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
