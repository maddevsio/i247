import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { cliCommand } from './cli-command.js';
import type { WorkflowThread } from './management-state.js';

const observation = z.object({
  run: z.object({ runId: z.string(), workflow: z.string(), parentRunId: z.string().nullable() }),
  steps: z.array(z.object({
    name: z.string(), kind: z.string(), status: z.string(), result: z.unknown(),
    threadId: z.string().nullable(), environmentId: z.string().nullable(),
  })),
});
const execute = promisify(execFile);

async function show(run: string) {
  const [command, ...prefix] = cliCommand(['t3']);
  const result = await execute(command, [...prefix, 'workflow', 'show', '--json', run], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 1048576,
  });
  return observation.parse(JSON.parse(result.stdout));
}

export async function verifyTaskAgentReceipt(parentId: string, name: string, expected: WorkflowThread) {
  const parent = await show(parentId);
  const childId = parent.steps.find(step => step.name === 'run-assigned-task/start' && step.kind === 'step' && step.status === 'completed')?.result;
  if (parent.run.runId !== parentId || parent.run.workflow !== 'i247-management' || typeof childId !== 'string' || !childId) {
    throw new VerbRefusal('T3 has no confirmed task run for this management workflow.');
  }
  const child = await show(childId);
  const step = child.steps.find(entry => entry.name === name && entry.kind === 'agent' && entry.status === 'completed');
  if (child.run.runId !== childId || child.run.workflow !== 'i247-task' || child.run.parentRunId !== parentId
    || step?.threadId !== expected.threadId || step.environmentId !== null && step.environmentId !== expected.environment) {
    throw new VerbRefusal('T3 did not confirm the assigned agent receipt for this task step.');
  }
  return step.result;
}
