import { z } from 'zod';

const id = z.string().min(1);
const count = z.int().nonnegative();
const turn = z.object({
  providerTurnId: id.optional(), nativeTurnId: id.optional(),
  threadId: id, providerThreadId: id, nativeThreadId: id, attemptId: id,
  rootNodeId: id, runId: id, payload: z.object({ tokenUsage: z.object({
    usedTokens: z.number().nonnegative(), maxTokens: z.number().nullable(), updatedAt: id,
  }) }),
});

export const observationInput = z.object({
  subject: z.object({ role: id, instance: id, threadId: id, bindingSource: id }),
  now: id, freshMs: z.number().nonnegative(),
  context: z.object({
    source: id, provider: id, supported: z.boolean(), schemaSupported: z.boolean(),
    activeProviderThreadId: id, nativeThreadId: id,
    compactionObservedAt: z.string().nullable(),
    turns: z.array(turn),
    attempts: z.array(z.object({ attemptId: id, threadId: id, providerThreadId: id,
      nativeThreadId: id, rootNodeId: id, runId: id })),
    runs: z.array(z.object({ runId: id, threadId: id })),
  }).nullable(),
  runtime: z.object({
    source: id.optional(), observedAt: id, thread: z.object({ threadId: id, activeRunId: id.nullable(), latestRunId: id.nullable().optional(), status: id,
      providerInstanceId: id.optional(), model: id.optional(),
      pendingRequestCount: count, blockedOnThreadWait: z.boolean().nullable(),
      pendingBackgroundTasks: z.array(z.object({ taskId: id, kind: id })).nullable(),
    }),
    recentRuns: z.array(z.object({ runId: id, status: id, requestedAt: id })),
  }).nullable(),
  queue: z.object({ source: z.literal('T3 Orchestrator V2').optional(), observedAt: id, threadId: id, startsAtBeginning: z.boolean(),
    pages: z.array(z.object({ items: z.array(z.object({ queuedRunId: id, requestedAt: id.optional() })),
      nextCursor: z.number().nullable() })),
  }).nullable(),
  questions: z.object({ observedAt: id, threadId: id, requestIds: z.array(id) }).nullable(),
  control: z.object({ queuedRunId: id, priority: id, critical: z.boolean(),
    deadline: id, authority: id }).nullable(),
});

export type ObservationInput = z.infer<typeof observationInput>;

export function observationAge(timestamp: string, now: string): number | null {
  const age = Date.parse(now) - Date.parse(timestamp);
  return Number.isFinite(age) && age >= 0 ? age : null;
}
