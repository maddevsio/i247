import { readContextSnapshot } from './context-reader.js';
import { execFileSync } from 'node:child_process';
import { cliCommand, nodeEnvironment } from '../../runtime/cli-command.js';
import { observeT3Queue } from '../../runtime/t3-observe.js';
import { observationInput, type ObservationInput } from './input.js';
import { projectThreadObservation } from './observation.js';

const threadReadTimeoutMs = 30_000;

function acquisition(metadata: boolean, context: boolean) {
  if (context) return metadata ? 'thread-metadata-and-context' : 'context-only';
  return metadata ? 'thread-metadata-only' : 'thread-metadata-unavailable';
}

function showThread(command: string[], threadId: string, timeout = threadReadTimeoutMs) {
  return execFileSync(command[0], [...command.slice(1), 'thread', 'show', threadId, '--messages', '0', '--json'], {
    encoding: 'utf8', env: nodeEnvironment(), timeout, killSignal: 'SIGKILL', maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
  });
}

async function observeQueue(threadId: string, remaining: number): Promise<ObservationInput['queue']> {
  try {
    const snapshot = await observeT3Queue(threadId, AbortSignal.timeout(remaining));
    return { source: 'T3 Orchestrator V2', observedAt: snapshot.observedAt, threadId: snapshot.threadId, startsAtBeginning: true,
      pages: [{ items: snapshot.queue.map(run => ({ queuedRunId: run.runId, requestedAt: run.requestedAt })), nextCursor: null }] };
  } catch {
    return null;
  }
}

function observeRuntime(cli: string | string[], threadId: string, now: () => string, timeout: number) {
  const command = cliCommand(typeof cli === 'string' ? [cli] : cli);
  try {
    const raw: unknown = JSON.parse(showThread(command, threadId, timeout));
    const thread = typeof raw === 'object' && raw !== null && 'thread' in raw ? raw.thread : null;
    const parsed = observationInput.shape.runtime.safeParse({
      source: 'T3 CLI thread show', observedAt: now(), thread, recentRuns: [],
    });
    if (!parsed.success) return { runtime: null, reason: 'thread metadata schema-incompatible' };
    if (parsed.data!.thread.threadId !== threadId) return { runtime: null, reason: 'thread metadata binding mismatch' };
    return { runtime: parsed.data, reason: 'thread metadata observed; CLI approvals unsupported' };
  } catch {
    return { runtime: null, reason: 'thread metadata reader unavailable or invalid JSON' };
  }
}

/** T3 CLI metadata and the Orchestrator V2 queue are independently observed. */
export async function readThreadMetadata(cli: string | string[], subject: ObservationInput['subject'],
  now: () => string, freshMs: number | undefined, contextPath?: string, timeout = threadReadTimeoutMs, queueDeadline?: number) {
  const startedAt = Date.now();
  const { runtime, reason } = observeRuntime(cli, subject.threadId, now, timeout);
  const contextRead = contextPath ? readContextSnapshot(contextPath, subject.threadId) : { context: null, reason: 'Context source unconfigured' };
  const remaining = Math.min(startedAt + timeout, queueDeadline ?? Infinity) - Date.now();
  const queue = remaining > 0 ? await observeQueue(subject.threadId, remaining) : null;
  const collectedAt = queue || contextPath ? now() : runtime?.observedAt ?? now();
  const freshness = freshMs ?? 0;
  const facts = projectThreadObservation({ subject, now: collectedAt, freshMs: freshness, runtime,
    context: contextRead.context, queue, questions: null, control: null }, freshness === 0);
  if (contextRead.context === null) facts.context.reason = contextRead.reason;
  return { ...facts, acquisition: acquisition(Boolean(runtime), Boolean(contextRead.context)),
    acquisitionReason: `${reason}; ${contextRead.reason}`, capabilities: { threadMetadata: runtime ? 'observed' : 'unknown',
      context: contextRead.context ? 'observed-source' : 'unknown', queue: facts.queue.queuedCount === null ? 'unknown' : 'observed',
      approvals: 'unsupported' } };
}
