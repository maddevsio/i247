import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { t3OrchestrationRequest } from './t3-orchestration-rpc.js';
import { withT3Session } from './t3-read-session.js';
import { discoverT3Reader, t3Refusal } from './t3-read-transport.js';
import { readT3ThreadLifecycle } from './t3-thread-projection.js';

const receipt = z.object({ sequence: z.int().nonnegative() });

/** One dispatch to an existing thread. A lost acknowledgement never triggers a transport retry. */
export async function queueT3Message(threadId: string, text: string, beforeDispatch?: () => void) {
  const { home, origin } = await discoverT3Reader();
  return withT3Session(home, async token => {
    const thread = await readT3ThreadLifecycle(origin, token, threadId);
    if (thread.archivedAt || thread.deletedAt) throw t3Refusal('THREAD_NOT_FOUND', 'the digest recipient is archived or deleted');
    const result = await t3OrchestrationRequest(origin, token, {
      tag: 'orchestration.dispatchCommand',
      payload: {
        type: 'message.dispatch', commandId: randomUUID(), messageId: randomUUID(), threadId, text, attachments: [],
        dispatchMode: { type: 'queue_after_active' }, createdBy: 'user', creationSource: 'server',
      },
    }, beforeDispatch);
    if (!receipt.safeParse(result).success) throw t3Refusal('INCOMPATIBLE', 'invalid T3 message dispatch receipt');
  }, ['read', 'operate']);
}
