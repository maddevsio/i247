import { z } from 'zod';
import { discoverT3Reader, t3ReadRequest, t3Refusal } from './t3-read-transport.js';
import { withT3Session } from './t3-read-session.js';

export const threadLifecycle = z.object({
  id: z.string().min(1), archivedAt: z.iso.datetime().nullable(), deletedAt: z.iso.datetime().nullable(),
});
export const t3RunStatus = z.enum(['preparing', 'queued', 'starting', 'running', 'waiting', 'completed', 'interrupted', 'failed', 'cancelled', 'rolled_back']);
const lifecycleProjection = z.object({ projection: z.object({ thread: threadLifecycle }) });

export function boundedThread(origin: URL, token: string, threadId: string, deadline?: AbortSignal) {
  return t3ReadRequest(origin, `/api/orchestration/threads/${encodeURIComponent(threadId)}/bounded`, token, 'GET', deadline);
}

export async function readT3ThreadLifecycle(origin: URL, token: string, threadId: string) {
  const result = lifecycleProjection.safeParse(await boundedThread(origin, token, threadId));
  if (!result.success || result.data.projection.thread.id !== threadId) {
    throw t3Refusal('INCOMPATIBLE', 'invalid or mismatched thread lifecycle');
  }
  return result.data.projection.thread;
}

export async function observeT3ThreadLifecycle(threadId: string) {
  const { home, origin } = await discoverT3Reader();
  return withT3Session(home, token => readT3ThreadLifecycle(origin, token, threadId));
}
