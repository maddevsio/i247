import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { selectedConfigSource } from '../config/source.js';
import { checkBindingPlacement, requireSessionPlacement, sessionBindingKey } from '../config/state/bindings.js';
import { readT3Thread } from '../runtime/t3-thread.js';
import { quote } from '../onboarding/process.js';
import type { BodyState } from '../publication/github-body.js';
import type { projectTaskStatus } from './status.js';

type Assignment = NonNullable<BodyState['assignment']>;
const delegateThread = z.object({ thread: z.object({ threadId: z.string(), parentThreadId: z.string().min(1), relationshipToParent: z.literal('subagent') }) });

export function taskStatusStart(config: FactoryConfig, status: ReturnType<typeof projectTaskStatus>) {
  if (status.nativeState !== 'open' || !status.assignment?.active || status.phase !== '⏳ pending — assigned; execution unverified') return;
  return delegateStart(config, status.assignment, status.issue, status.execution);
}

export function currentTaskExecution(state: BodyState | null) {
  return state?.assignment?.active && state.execution?.assignmentId === state.assignment.id && state.execution.workCycle === state.assignment.workCycle ? state.execution : null;
}

/** Match task-start admission without writing placement or worker progress. */
export function delegateStart(config: FactoryConfig, assignment: Assignment, issue: number, execution: BodyState['execution']) {
  const { role, sessionId, owner } = assignment;
  const parentRole = config.topology.actors[role]?.parent;
  if (!parentRole) return;
  if (execution?.startedAt) return { state: 'started', phase: `⏳ in progress — started ${execution.startedAt}`,
    reason: `Current owner/cycle start recorded at ${execution.startedAt}.`, next: execution.next ?? `${owner} publishes task-impl for this assignment/cycle`,
    trigger: 'Owner publishes task-impl for this assignment/cycle', nextCommand: null };
  const trigger = 'Worker-authored task-start for this assignment/cycle';
  const checkpoint = execution ? checkpointBlocker(owner) : null;
  try {
    requireSessionPlacement(config, { role, sessionId }, String(issue));
    return checkpoint ?? { state: 'ready', phase: '⏳ pending — assigned; ready to start', reason: 'Current task-scoped delegate placement receipt verified. Worker start is pending.',
      next: `${owner} runs task-start with its assigned session and worker checkout`, trigger, nextCommand: null };
  } catch (error) {
    const { next, nextCommand } = placementAction(config, assignment, parentRole, String(issue));
    return { state: 'blocked', phase: '⛔ blocked — assigned; start-blocked',
      reason: checkpoint ? `${checkpoint.reason} ${(error as Error).message}` : (error as Error).message,
      trigger: checkpoint ? 'Configured parent verifies delegate placement and worker reconciles the checkpoint' : 'Configured parent registers verified delegate placement, then the worker runs task-start',
      next: checkpoint ? `After verified binding, ${checkpoint.next}. ${next}` : next, nextCommand };
  }
}

function checkpointBlocker(owner: string) {
  return { state: 'blocked', phase: '⛔ blocked — assigned; checkpoint reconciliation required',
    reason: 'Current owner/cycle checkpoint has no recorded start. task-start cannot backdate it.',
    next: `${owner} reconciles the existing checkpoint, current assignment and any candidate PR head`,
    trigger: 'Worker reconciles the current checkpoint', nextCommand: null };
}

function placementAction(config: FactoryConfig, assignment: Assignment, parentRole: string, task: string) {
  const { role, sessionId } = assignment;
  if (assignment.session?.backend === 'orca') return {
    next: `${parentRole}: reconcile the existing Orca task and dispatch readback for #${task}, then explicitly bind the verified worker.`,
    nextCommand: null,
  };
  const parent = observeHostParent(config, sessionId);
  if (!parent) return { next: `${parentRole}: read the T3 child receipt for ${sessionId} to observe its actual parent thread ID and confirm the launch was for task #${task}, then run state bind.`, nextCommand: null };
  const verify = `Verify task #${task} against the T3 launch receipt for ${sessionId}`;
  const placement = { kind: 'delegate' as const, role, task, parentRole, parentThreadId: parent };
  try { checkBindingPlacement(config, placement); }
  catch (error) { return { next: `${(error as Error).message}. ${verify} before state bind.`, nextCommand: null }; }
  if (!config.roles[parentRole].permissions.includes('config.operational')) return { next: `${parentRole}: ${verify} and give the observed placement to a role with config.operational for state bind.`, nextCommand: null };
  const args = ['--role', parentRole, '--session', parent, '--key', sessionBindingKey(role, sessionId, task), '--value', sessionId,
    '--text', `T3 thread show ${sessionId} and its launch receipt`, '--placement', JSON.stringify(placement)];
  const path = selectedConfigSource(config, 'invocation');
  if (path) args.push('--config', path);
  return { next: `${parentRole}: ${verify}, then run the placement command.`, nextCommand: `i247 state bind ${args.map(quote).join(' ')}` };
}

function observeHostParent(config: FactoryConfig, sessionId: string) {
  const command = config.scheduling?.command;
  if (!command) return;
  try {
    const { thread } = delegateThread.parse(readT3Thread(command, sessionId, 0));
    if (thread.threadId === sessionId) return thread.parentThreadId;
  } catch { /* Read failure leaves the actual parent unobserved. */ }
}
