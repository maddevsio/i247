import { readT3Thread } from './t3-thread.js';
import { z } from 'zod';

/** The installed CLI exposes counts, but no message timestamps for a measured rate. */
export function coordinatorTurnRate(cli?: string, thread?: string) {
  const unknown = { turnsPerHour: null, source: thread ?? null };
  if (!cli || !thread) return { ...unknown, reason: 'Configure the T3 CLI path and coordinator thread id through the command sensor adapter.' };
  try {
    const value = readT3Thread(cli, thread);
    const activity = z.object({ thread: z.object({ threadId: z.literal(thread), runCount: z.number().int().nonnegative() }),
      messages: z.array(z.object({ role: z.string() })) }).parse(value);
    return { ...unknown, runCount: activity.thread.runCount, sampledAssistantMessages: activity.messages.filter(message => message.role === 'assistant').length,
      reason: 'T3 thread show JSON omits message timestamps; turn rate in a measured window is unknown. Expose timestamps in the existing T3 CLI to enable it.' };
  } catch {
    return { ...unknown, reason: 'T3 CLI activity unavailable; no turn rate inferred.' };
  }
}
