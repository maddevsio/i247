import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { t3OrchestrationRequest } from '../t3/orchestration-rpc.js';
import { withT3Session } from '../t3/read-session.js';
import { discoverT3Reader, t3Refusal } from '../t3/read-transport.js';
import { boundedThread, t3RunStatus, threadLifecycle } from '../t3/thread-projection.js';

const id = z.string().min(1);
const projection = z.object({ projection: z.object({
  thread: threadLifecycle,
  runs: z.array(z.object({ id, status: t3RunStatus, ordinal: z.int(), userMessageId: id.nullish(), providerThreadId: id.nullish() })),
  messages: z.array(z.object({ id, text: z.string() })),
  providerThreads: z.array(z.object({ id, providerSessionId: id.nullish() })),
  providerSessions: z.array(z.object({ id, capabilities: z.object({ turns: z.object({
    supportsActiveSteering: z.boolean(), supportsQueuedMessages: z.boolean(), supportsInterrupt: z.boolean(), supportsSteeringByInterruptRestart: z.boolean(),
  }) }).optional() })),
}) });
const receipt = z.object({ sequence: z.int().nonnegative() });
const activeStatuses = new Set(['preparing', 'starting', 'running', 'waiting']);
type Projection = z.infer<typeof projection>['projection'];
type Run = Projection['runs'][number];
type DigestPlan = { threadId: string; scope: string; text: string; steer: boolean; onQueueOnly?: () => void };
type Digest = DigestPlan & { beforeDispatch: () => void };

function observedActiveRun(thread: Projection) {
  return thread.runs.filter(run => activeStatuses.has(run.status)).sort((a, b) => b.ordinal - a.ordinal)[0];
}

function queueOnly(thread: Projection, active: Run) {
  const provider = thread.providerThreads.find(item => item.id === active.providerThreadId);
  const turns = thread.providerSessions.find(item => item.id === provider?.providerSessionId)?.capabilities?.turns;
  return turns && !turns.supportsActiveSteering && turns.supportsQueuedMessages
    && !(turns.supportsInterrupt && turns.supportsSteeringByInterruptRestart);
}

function queueCommand(thread: Projection, prefix: string, text: string) {
  const queued = thread.runs.filter(run => run.status === 'queued' && run.userMessageId?.startsWith(prefix));
  if (queued.length > 1) throw t3Refusal('INCOMPATIBLE', 'multiple pending runs for this schedule; inspect the recipient queue');
  const pending = queued[0];
  if (!pending) return messageCommand(prefix, text, { type: 'queue_after_active' });
  const message = thread.messages.find(message => message.id === pending.userMessageId);
  if (!message) throw t3Refusal('INCOMPATIBLE', 'pending digest text missing from T3 projection');
  if (message.text !== text) return { type: 'queued-run.edit' as const, runId: pending.id, text };
}

function messageCommand(prefix: string, text: string, dispatchMode: { type: 'queue_after_active' } | { type: 'steer_active'; targetRunId: string }) {
  return { type: 'message.dispatch' as const, messageId: prefix + randomUUID(), text, attachments: [], dispatchMode, createdBy: 'user', creationSource: 'server' };
}

function digestCommand(thread: Projection, digest: DigestPlan) {
  // IDs establish ownership without matching message text or adding local queue state.
  const prefix = `i247-digest:${createHash('sha256').update(digest.scope).digest('hex')}:`;
  const active = digest.steer ? observedActiveRun(thread) : undefined;
  if (!active) return queueCommand(thread, prefix, digest.text);
  if (!queueOnly(thread, active)) return messageCommand(prefix, digest.text, { type: 'steer_active', targetRunId: active.id });
  const command = queueCommand(thread, prefix, `URGENT: ${digest.text}`);
  if (command) digest.onQueueOnly?.();
  return command;
}

async function withDigestCommand<T>(digest: DigestPlan, scope: 'read' | readonly ['read', 'operate'],
  apply: (command: ReturnType<typeof digestCommand>, origin: URL, token: string) => T | Promise<T>) {
  const { home, origin } = await discoverT3Reader();
  return withT3Session(home, async token => {
    const result = projection.safeParse(await boundedThread(origin, token, digest.threadId));
    if (!result.success || result.data.projection.thread.id !== digest.threadId) {
      throw t3Refusal('INCOMPATIBLE', 'invalid or mismatched thread projection');
    }
    const thread = result.data.projection;
    if (thread.thread.archivedAt || thread.thread.deletedAt) throw t3Refusal('THREAD_NOT_FOUND', 'the digest recipient is archived or deleted');
    return apply(digestCommand(thread, digest), origin, token);
  }, scope);
}

export function previewT3Digest(digest: DigestPlan) {
  return withDigestCommand(digest, 'read', command => command?.text);
}

/** Observe once per eligible digest and issue at most one command against that observation. */
export function deliverT3Digest(digest: Digest) {
  return withDigestCommand(digest, ['read', 'operate'], async (command, origin, token) => {
    if (!command) return 'unchanged' as const;
    const response = await t3OrchestrationRequest(origin, token, {
      tag: 'orchestration.dispatchCommand',
      payload: { commandId: randomUUID(), threadId: digest.threadId, ...command },
    }, digest.beforeDispatch);
    if (!receipt.safeParse(response).success) throw t3Refusal('INCOMPATIBLE', 'invalid T3 message dispatch receipt');
    return { message: command.text };
  });
}
