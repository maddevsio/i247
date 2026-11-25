import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { cliCommand } from './cli-command.js';
import type { WorkflowThread } from './management-state.js';

const observation = z.object({
  run: z.object({ runId: z.string(), workflow: z.string(), parentRunId: z.string().nullable(), status: z.string().optional() }),
  steps: z.array(z.object({
    name: z.string(), kind: z.string(), status: z.string(), result: z.unknown(),
    threadId: z.string().nullable(), environmentId: z.string().nullable(),
  })),
});
const briefingSchema = z.object({ briefingRead: z.literal(true) });
const execute = promisify(execFile);

async function show(run: string) {
  const [command, ...prefix] = cliCommand(['t3']);
  const result = await execute(command, [...prefix, 'workflow', 'show', '--json', run], {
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
  return verifyManagementRunStatus(runId, workflow, ['running', 'waiting'], 'T3 did not confirm the selected active management workflow.');
}

export function verifyTerminalManagementRun(runId: string, workflow: string) {
  return verifyManagementRunStatus(runId, workflow, ['completed', 'stopped', 'cancelled', 'skipped'],
    `Management workflow ${runId} must reach a terminal state before this SQLite upgrade.`);
}

export async function verifyTaskAgentReceipt(parentId: string, name: string, expected: WorkflowThread, briefing?: string) {
  const parent = await show(parentId);
  const childId = parent.steps.find(step => step.name === 'run-assigned-task/start' && step.kind === 'step' && step.status === 'completed')?.result;
  if (parent.run.runId !== parentId || parent.run.workflow !== 'i247-management' || typeof childId !== 'string' || !childId) {
    throw new VerbRefusal('T3 has no confirmed task run for this management workflow.');
  }
  const child = await show(childId);
  if (child.run.runId !== childId || child.run.workflow !== 'i247-task' || child.run.parentRunId !== parentId) {
    throw new VerbRefusal('T3 task run does not belong to the confirmed management workflow.');
  }
  return verifyAgentAfterBriefing(child.steps, name, expected, briefing);
}

export async function verifyManagementAgentReceipt(runId: string, name: string, expected: WorkflowThread, briefing?: string) {
  const receipt = await show(runId);
  if (receipt.run.runId !== runId || receipt.run.workflow !== 'i247-management') {
    throw new VerbRefusal('T3 did not confirm the management workflow.');
  }
  return verifyAgentAfterBriefing(receipt.steps, name, expected, briefing);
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
