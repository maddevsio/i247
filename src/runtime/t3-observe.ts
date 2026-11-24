import { z } from 'zod';
import { withT3ReadSession } from './t3-read-session.js';
import { discoverT3Reader, t3ReadRequest, t3Refusal } from './t3-read-transport.js';
import { readT3ScheduleSnapshot } from './t3-schedule-snapshot.js';

const id = z.string().min(1);
const saturday = 6;
const scheduleSnapshot = z.object({
  timeZone: z.string().min(1),
  tasks: z.array(z.object({
    id, title: z.string(), prompt: z.string(), enabled: z.boolean(), projectId: id, threadId: id.nullable(),
    schedule: z.discriminatedUnion('type', [
      z.object({ type: z.literal('interval'), everyMs: z.int().positive() }),
      z.object({ type: z.literal('fixed_time'), timeOfDay: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), weekdays: z.array(z.int().min(0).max(saturday)).optional() }),
    ]),
  })),
});

const queueProjection = z.object({
  snapshotSequence: z.int().nonnegative(),
  projection: z.object({
    thread: z.object({ id }),
    runs: z.array(z.object({
      id, status: z.enum(['preparing', 'queued', 'starting', 'running', 'waiting', 'completed', 'interrupted', 'failed', 'cancelled', 'rolled_back']),
      ordinal: z.int(), queuePosition: z.int().nullish(), queueHeld: z.boolean().optional(),
      requestedAt: z.iso.datetime(), userMessageId: id.nullish(),
    })),
  }),
});

async function readSchedules(origin: URL, token: string) {
  const result = scheduleSnapshot.safeParse(await readT3ScheduleSnapshot(origin, token));
  if (!result.success) throw t3Refusal('INCOMPATIBLE', 'invalid initial schedule snapshot');
  return { kind: 't3-schedules' as const, ...result.data };
}

async function readQueue(origin: URL, token: string, threadId: string) {
  const path = `/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded`;
  const result = queueProjection.safeParse(await t3ReadRequest(origin, path, token, 'GET'));
  if (!result.success || result.data.projection.thread.id !== threadId) {
    throw t3Refusal('INCOMPATIBLE', 'invalid or mismatched thread projection');
  }
  const queue = result.data.projection.runs.filter(run => run.status === 'queued')
    .sort((a, b) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal) || a.ordinal - b.ordinal)
    .map(run => ({ runId: run.id, requestedAt: run.requestedAt, held: run.queueHeld ?? false, userMessageId: run.userMessageId ?? null }));
  return { kind: 't3-queue' as const, threadId, snapshotSequence: result.data.snapshotSequence, queue };
}

/** Discover and authenticate per observation so a reconnect cannot reuse stale state. */
export async function observeT3(thread?: string) {
  const { home, origin, descriptor } = await discoverT3Reader();
  return withT3ReadSession(home, async token => {
    const observation = thread === undefined ? await readSchedules(origin, token) : await readQueue(origin, token, thread);
    return { ...descriptor, observedAt: new Date().toISOString(), ...observation };
  });
}
