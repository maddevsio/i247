import { execFileSync } from 'node:child_process';
import { cliCommand, nodeEnvironment } from '../../runtime/cli-command.js';
import { observationInput, type ObservationInput } from './input.js';
import { projectThreadObservation } from './observation.js';

/** Only the verified metadata command is executable; absent capabilities stay unsupported. */
export function readThreadMetadata(cli: string | string[], subject: ObservationInput['subject'],
  now: () => string, freshMs: number) {
  const command = cliCommand(typeof cli === 'string' ? [cli] : cli);
  let runtime: ObservationInput['runtime'] = null;
  let reason = 'thread metadata observed; occupancy, queue and approvals unsupported';
  try {
    const output = execFileSync(command[0], [...command.slice(1), 'thread', 'show', subject.threadId, '--messages', '0', '--json'], {
      encoding: 'utf8', env: nodeEnvironment(), timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const raw: unknown = JSON.parse(output);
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
  const facts = projectThreadObservation({ subject, now: runtime?.observedAt ?? now(), freshMs, runtime,
    context: null, queue: null, questions: null, control: null });
  return { ...facts, acquisition: runtime ? 'thread-metadata-only' : 'thread-metadata-unavailable',
    acquisitionReason: reason, capabilities: { threadMetadata: runtime ? 'observed' : 'unknown',
      context: 'unsupported', queue: 'unsupported', approvals: 'unsupported' } };
}
