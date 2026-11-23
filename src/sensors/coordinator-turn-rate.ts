import { millisecondsPerHour } from '../model/time-units.js';
import { readT3Thread } from '../runtime/t3-thread.js';
import { z } from 'zod';

const activitySchema = z.object({ thread: z.object({ threadId: z.string(), runCount: z.int().nonnegative(), createdAt: z.iso.datetime().optional() }),
  messages: z.array(z.object({ role: z.string() })) });

/** Lifetime run average; the CLI does not expose a timestamped recent-run window. */
export function coordinatorTurnRate(cli?: string | string[], thread?: string) {
  const unknown = { turnsPerHour: null, source: thread ?? null };
  if (!cli || !thread) return { ...unknown, reason: 'Configure scheduling.command and observe/register the actual audience with state bind; missing or stale runtime bindings remain unresolved.' };
  try {
    const value = readT3Thread(cli, thread);
    const activity = activitySchema.parse(value);
    if (activity.thread.threadId !== thread) throw new Error('T3 thread identity mismatch');
    const until = Date.now();
    const since = activity.thread.createdAt;
    if (since && Date.parse(since) < until) return { turnsPerHour: activity.thread.runCount * millisecondsPerHour / (until - Date.parse(since)),
      source: thread, window: 'lifetime', since, until: new Date(until).toISOString(), runCount: activity.thread.runCount,
      reason: 'Lifetime run average since thread creation, not a recent activity rate; T3 CLI omits message timestamps.' };
    return { ...unknown, runCount: activity.thread.runCount, sampledAssistantMessages: activity.messages.filter(message => message.role === 'assistant').length,
      reason: 'T3 thread show JSON omits message timestamps and a usable creation time; turn rate is unknown.' };
  } catch {
    return { ...unknown, reason: 'T3 CLI activity unavailable; no turn rate inferred.' };
  }
}
