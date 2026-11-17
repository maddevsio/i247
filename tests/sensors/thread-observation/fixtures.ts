import type { ObservationInput } from '../../../src/sensors/thread-observation/input.js';

export function snapshot(): ObservationInput {
  return {
    subject: { role: 'planner', instance: 'external', threadId: 'thread-A', bindingSource: 'runtime-registered' },
    now: '2030-01-01T12:00:00Z', freshMs: 60000,
    context: {
      source: 'verified-provider-last-turn', provider: 'synthetic-provider', supported: true, schemaSupported: true,
      activeProviderThreadId: 'provider-A', nativeThreadId: 'native-A', compactionObservedAt: null,
      turns: [{ threadId: 'thread-A', providerThreadId: 'provider-A', nativeThreadId: 'native-A',
        attemptId: 'attempt-A', rootNodeId: 'root-A', runId: 'run-A',
        payload: { tokenUsage: { usedTokens: 80, maxTokens: 100, updatedAt: '2030-01-01T11:59:50Z' } } }],
      attempts: [{ threadId: 'thread-A', providerThreadId: 'provider-A', nativeThreadId: 'native-A',
        attemptId: 'attempt-A', rootNodeId: 'root-A', runId: 'run-A' }],
      runs: [{ runId: 'run-A', threadId: 'thread-A' }],
    },
    runtime: { observedAt: '2030-01-01T12:00:00Z',
      thread: { threadId: 'thread-A', activeRunId: null, status: 'completed', pendingRequestCount: 0,
        blockedOnThreadWait: false, pendingBackgroundTasks: [] }, recentRuns: [] },
    queue: { observedAt: '2030-01-01T12:00:00Z', threadId: 'thread-A', startsAtBeginning: true,
      pages: [{ items: [], nextCursor: null }] },
    questions: { observedAt: '2030-01-01T12:00:00Z', threadId: 'thread-A', requestIds: [] }, control: null,
  };
}
