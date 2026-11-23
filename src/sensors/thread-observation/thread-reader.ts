import { readContextSnapshot } from './context-reader.js';
import { execFileSync } from 'node:child_process';
import { cliCommand, nodeEnvironment } from '../../runtime/cli-command.js';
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

/** Only the verified metadata command is executable; absent capabilities stay unsupported. */
export function readThreadMetadata(cli: string | string[], subject: ObservationInput['subject'],
  now: () => string, freshMs: number, contextPath?: string, timeout?: number) {
  const command = cliCommand(typeof cli === 'string' ? [cli] : cli);
  let runtime: ObservationInput['runtime'] = null;
  let reason = 'thread metadata observed; CLI context, queue and approvals unsupported';
  try {
    const raw: unknown = JSON.parse(showThread(command, subject.threadId, timeout));
    const thread = typeof raw === 'object' && raw !== null && 'thread' in raw ? raw.thread : null;
    const parsed = observationInput.shape.runtime.safeParse({
      source: 'T3 CLI thread show', observedAt: now(), thread, recentRuns: [],
    });
    if (!parsed.success) reason = 'thread metadata schema-incompatible';
    else if (parsed.data!.thread.threadId !== subject.threadId) reason = 'thread metadata binding mismatch';
    else runtime = parsed.data;
  } catch {
    reason = 'thread metadata reader unavailable or invalid JSON';
  }
  const contextRead = contextPath ? readContextSnapshot(contextPath, subject.threadId) : { context: null, reason: 'Context source unconfigured' };
  const collectedAt = contextPath ? now() : runtime?.observedAt ?? now();
  const facts = projectThreadObservation({ subject, now: collectedAt, freshMs, runtime,
    context: contextRead.context, queue: null, questions: null, control: null });
  if (contextRead.context === null) facts.context.reason = contextRead.reason;
  return { ...facts, acquisition: acquisition(Boolean(runtime), Boolean(contextRead.context)),
    acquisitionReason: `${reason}; ${contextRead.reason}`, capabilities: { threadMetadata: runtime ? 'observed' : 'unknown',
      context: contextRead.context ? 'observed-source' : 'unknown', queue: 'unsupported', approvals: 'unsupported' } };
}
