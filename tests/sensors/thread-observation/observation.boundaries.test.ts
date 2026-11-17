import { describe, expect, it } from 'vitest';
import { projectThreadObservation, threadObservationBrief } from '../../../src/sensors/thread-observation/observation.js';
import { snapshot } from './fixtures.js';

describe('identity, telemetry and clock boundaries', () => {
  it.each(['threadId', 'providerThreadId', 'nativeThreadId', 'rootNodeId', 'runId', 'attemptId'] as const)(
    'rejects attempt %s mismatch', key => {
      const input = snapshot(); input.context!.attempts[0][key] = 'other';
      expect(projectThreadObservation(input).context.fidelity).toBe('unknown');
    });
  it.each(['threadId', 'providerThreadId', 'nativeThreadId'] as const)('rejects turn %s mismatch', key => {
    const input = snapshot(); input.context!.turns[0][key] = 'other';
    expect(projectThreadObservation(input).context.fidelity).toBe('unknown');
  });
  it('requires an existing owning run in the subject thread', () => {
    const input = snapshot(); input.context!.runs[0].threadId = 'other';
    expect(projectThreadObservation(input).context.fidelity).toBe('unknown');
    input.context!.runs = [];
    expect(projectThreadObservation(input).context.fidelity).toBe('unknown');
  });
  it('selects latest valid timestamp rather than array order', () => {
    const input = snapshot(); const turns = input.context!.turns;
    const older = structuredClone(turns[0]); older.payload.tokenUsage.updatedAt = '2030-01-01T11:59:40Z';
    older.payload.tokenUsage.usedTokens = 10; turns.push(older);
    expect(projectThreadObservation(input).context.usedTokens).toBe(80);
  });
  it.each(['bad-time', '2030-01-01T12:00:01Z'])('does not treat %s telemetry as current', timestamp => {
    const input = snapshot(); input.context!.turns[0].payload.tokenUsage.updatedAt = timestamp;
    expect(projectThreadObservation(input).context.fidelity).toBe('unknown');
    input.context!.compactionObservedAt = timestamp;
    input.context!.turns[0].payload.tokenUsage.updatedAt = '2030-01-01T11:59:50Z';
    expect(projectThreadObservation(input).context.reason).toContain('invalidated');
  });
  it.each([null, 0, -1, 50])('preserves unknown/anomalous capacity for limit %s', maxTokens => {
    const input = snapshot(); input.context!.turns[0].payload.tokenUsage.maxTokens = maxTokens;
    expect(projectThreadObservation(input).context).toMatchObject({ remaining: null, actionableFillRatio: null });
  });
  it('invalid clocks and malformed input fail explicitly', () => {
    const input = snapshot(); input.now = 'invalid';
    expect(() => projectThreadObservation(input)).toThrow('invalid observation clock');
    expect(() => projectThreadObservation({})).toThrow();
  });
});

describe('bounded queue coverage and independent source freshness', () => {
  it.each(['missing', 'wrong-thread', 'stale', 'future'])( 'keeps %s queue unknown', mode => {
    const input = snapshot();
    if (mode === 'missing') input.queue = null;
    if (mode === 'wrong-thread') input.queue!.threadId = 'other';
    if (mode === 'stale') input.queue!.observedAt = '2030-01-01T11:00:00Z';
    if (mode === 'future') input.queue!.observedAt = '2030-01-01T12:01:00Z';
    expect(projectThreadObservation(input).queue.visibleQueuedCount).toBeNull();
  });
  it.each(['missing', 'wrong-thread', 'stale'])( 'keeps %s runtime unknown', mode => {
    const input = snapshot();
    if (mode === 'missing') input.runtime = null;
    if (mode === 'wrong-thread') input.runtime!.thread.threadId = 'other';
    if (mode === 'stale') input.runtime!.observedAt = '2030-01-01T11:00:00Z';
    expect(projectThreadObservation(input).queue.runtime).toBeNull();
  });
  it.each(['missing', 'wrong-thread', 'stale'])( 'keeps %s questions unknown', mode => {
    const input = snapshot();
    if (mode === 'missing') input.questions = null;
    if (mode === 'wrong-thread') input.questions!.threadId = 'other';
    if (mode === 'stale') input.questions!.observedAt = '2030-01-01T11:00:00Z';
    expect(projectThreadObservation(input).queue.runtime!.inputWait).toBeNull();
  });
  it('preserves unknown background fields and explicit thread wait', () => {
    const input = snapshot(); input.runtime!.thread.pendingBackgroundTasks = null;
    input.runtime!.thread.blockedOnThreadWait = true;
    expect(projectThreadObservation(input).queue.runtime).toMatchObject({ backgroundTaskCount: null, execution: 'thread-wait' });
    input.runtime!.thread.pendingBackgroundTasks = [{ taskId: 'bg', kind: 'command' }];
    input.runtime!.thread.activeRunId = 'active';
    expect(projectThreadObservation(input).queue.runtime!.backgroundTaskCount).toBe(1);
  });
  it('deduplicates overlapping pages and requires timestamp coverage for every visible item', () => {
    const input = snapshot(); const item = { queuedRunId: 'q1', text: 'never retain chat', truncated: false };
    input.queue!.pages = [{ items: [item], nextCursor: 1 }, { items: [item, { queuedRunId: 'q2' }], nextCursor: null }];
    input.runtime!.recentRuns = [{ runId: 'q1', status: 'queued', requestedAt: '2030-01-01T11:59:00Z' }];
    const facts = projectThreadObservation(input);
    expect(facts.queue).toMatchObject({ complete: true, visibleQueuedCount: 2, oldestAgeMs: null });
    expect(JSON.stringify(facts)).not.toContain('never retain chat');
    input.runtime!.recentRuns.push({ runId: 'q2', status: 'running', requestedAt: '2030-01-01T11:59:00Z' });
    expect(projectThreadObservation(input).queue.oldestAgeMs).toBeNull();
  });
  it('does not claim complete coverage for a trailing subset, no pages or inconsistent page end', () => {
    const input = snapshot(); input.queue!.startsAtBeginning = false;
    expect(projectThreadObservation(input).queue.complete).toBe(false);
    input.queue!.startsAtBeginning = true; input.queue!.pages = [];
    expect(projectThreadObservation(input).queue.complete).toBe(false);
    input.queue!.pages = [{ items: [], nextCursor: null }, { items: [], nextCursor: null }];
    expect(projectThreadObservation(input).queue.complete).toBe(false);
  });
  it('human brief retains unknown values without implying health', () => {
    const input = snapshot(); input.context = null; input.queue = null; input.runtime = null;
    expect(threadObservationBrief(projectThreadObservation(input))).toContain('context unknown/unknown');
    expect(threadObservationBrief(projectThreadObservation(input))).toContain('Execution=unknown');
  });
});
