import { z } from 'zod';
import { withT3Session } from './read-session.js';
import { discoverT3Reader, t3Refusal } from './read-transport.js';
import { t3OrchestrationRequest } from './orchestration-rpc.js';
import { boundedThread, t3RunStatus, threadLifecycle } from './thread-projection.js';

const id = z.string().min(1);
const saturday = 6;
const scheduleSnapshot = z.object({
  timeZone: z.string().min(1),
  tasks: z.array(z.object({
    id, nextRunAt: z.iso.datetime().nullish(), title: z.string(), prompt: z.string(), enabled: z.boolean(), projectId: id, threadId: id.nullable(),
    threadMode: z.enum(['new_thread', 'continue', 'fresh_session']).optional(),
    schedule: z.discriminatedUnion('type', [
      z.object({ type: z.literal('interval'), everyMs: z.int().positive() }),
      z.object({ type: z.literal('once'), runAt: z.iso.datetime() }),
      z.object({ type: z.literal('webhook') }),
      z.object({ type: z.literal('fixed_time'), timeOfDay: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), weekdays: z.array(z.int().min(0).max(saturday)).optional() }),
    ]),
  })),
});

const queueProjection = z.object({
  snapshotSequence: z.int().nonnegative(),
  projection: z.object({
    thread: z.object({ id }),
    runs: z.array(z.object({
      id, status: t3RunStatus,
      ordinal: z.int(), queuePosition: z.int().nullish(), queueHeld: z.boolean().optional(),
      requestedAt: z.iso.datetime(), userMessageId: id.nullish(),
    })),
  }),
});

async function readSchedules(origin: URL, token: string) {
  const result = scheduleSnapshot.safeParse(await t3OrchestrationRequest(origin, token, { tag: 'scheduledTasks.subscribe', payload: {} }));
  if (!result.success) throw t3Refusal('INCOMPATIBLE', 'invalid initial schedule snapshot');
  return { kind: 't3-schedules' as const, ...result.data };
}

async function readQueue(origin: URL, token: string, threadId: string, deadline?: AbortSignal) {
  const result = queueProjection.safeParse(await boundedThread(origin, token, threadId, deadline));
  if (!result.success || result.data.projection.thread.id !== threadId) {
    throw t3Refusal('INCOMPATIBLE', 'invalid or mismatched thread projection');
  }
  const queue = result.data.projection.runs.filter(run => run.status === 'queued')
    .sort((a, b) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal) || a.ordinal - b.ordinal)
    .map(run => ({ runId: run.id, requestedAt: run.requestedAt, held: run.queueHeld ?? false, userMessageId: run.userMessageId ?? null }));
  return { kind: 't3-queue' as const, threadId, snapshotSequence: result.data.snapshotSequence, queue };
}

async function readObservation<T>(read: (origin: URL, token: string) => Promise<T>, deadline?: AbortSignal) {
  const { home, origin, descriptor } = await discoverT3Reader(deadline);
  return withT3Session(home, async token => {
    const observation = await read(origin, token);
    return { ...descriptor, observedAt: new Date().toISOString(), ...observation };
  }, 'read', deadline);
}

/** Discover and authenticate per observation so a reconnect cannot reuse stale state. */
export function observeT3Queue(threadId: string, deadline?: AbortSignal) {
  return readObservation((origin, token) => readQueue(origin, token, threadId, deadline), deadline);
}

export function observeT3(thread?: string) {
  return thread === undefined ? readObservation(readSchedules) : observeT3Queue(thread);
}

const destination = z.object({ projection: z.object({ thread: threadLifecycle.extend({
  projectId: id,
  modelSelection: z.object({ model: id.optional() }).passthrough(),
  runtimeMode: z.enum(['approval-required', 'auto-accept-edits', 'auto', 'full-access']),
  interactionMode: z.enum(['default', 'plan']),
}) }) });

export async function observeT3ScheduleDestination(threadId: string, allowMissingModel = false) {
  const { home, origin, descriptor } = await discoverT3Reader();
  return withT3Session(home, async token => {
    const result = destination.safeParse(await boundedThread(origin, token, threadId));
    if (!result.success || result.data.projection.thread.id !== threadId) throw t3Refusal('INCOMPATIBLE', 'invalid schedule recipient projection');
    const thread = result.data.projection.thread;
    if (!thread.modelSelection.model && !allowMissingModel) throw t3Refusal('INCOMPATIBLE', 'invalid schedule recipient projection');
    if (thread.archivedAt || thread.deletedAt) throw t3Refusal('THREAD_NOT_FOUND', 'the bound schedule recipient is archived or deleted');
    return { environmentId: descriptor.environmentId, home, thread, ...await readSchedules(origin, token) };
  });
}

/** Prove the old timer is disabled and its exact continuation thread has drained. */
export async function requireT3ScheduleDrained(taskId: string, recipients: string[], environmentId?: string) {
  const observed = await readObservation(async (origin, token) => {
    const { tasks } = await readSchedules(origin, token);
    const task = tasks.find(task => task.id === taskId);
    if (!task?.threadId || task.enabled || task.threadMode !== 'continue' ||
      recipients.length !== 1 || recipients[0] !== task.threadId) {
      throw t3Refusal('UNAVAILABLE', 'cannot verify the disabled T3 timer and its original continuation target');
    }
    const result = queueProjection.safeParse(await boundedThread(origin, token, task.threadId));
    if (!result.success || result.data.projection.thread.id !== task.threadId) {
      throw t3Refusal('INCOMPATIBLE', 'cannot verify the original T3 target run projection');
    }
    return { runs: result.data.projection.runs };
  });
  if (environmentId && observed.environmentId !== environmentId) {
    throw t3Refusal('UNAVAILABLE', 'the T3 environment differs from the configured installation');
  }
  if (observed.runs.some(run => unsettledScheduleRun.has(run.status))) {
    throw t3Refusal('UNAVAILABLE', 'previously admitted T3 work may still be queued or running');
  }
}

const unsettledScheduleRun = new Set(['preparing', 'queued', 'starting', 'running', 'waiting']);

/** Use a separate short-lived operate session only for an admitted schedule write. */
export async function writeT3Schedule(environmentId: string, request: { tag: 'scheduledTasks.upsert' | 'scheduledTasks.setEnabled'; payload: object }, beforeDispatch?: () => void) {
  const { home, origin, descriptor } = await discoverT3Reader();
  if (descriptor.environmentId !== environmentId) throw t3Refusal('UNAVAILABLE', 'the T3 environment changed before apply');
  return withT3Session(home, token => t3OrchestrationRequest(origin, token, request, beforeDispatch), 'operate');
}
