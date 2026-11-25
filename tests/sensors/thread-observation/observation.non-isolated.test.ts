import { describe, expect, it } from 'vitest';
import { projectThreadObservation, threadObservationBrief } from '../../../src/sensors/thread-observation/observation.js';
import { snapshot } from './fixtures.js';

describe('research DATA context cases through production projection', () => {
  it('fresh: uses last-turn occupancy and renamed subject; one brief from the facts', () => {
    const facts = projectThreadObservation(snapshot());
    expect(facts.context).toMatchObject({ usedTokens: 80, maxTokens: 100, remaining: 20,
      fillRatio: 0.8, fidelity: 'observed', freshness: 'fresh-by-age' });
    expect(threadObservationBrief(facts)).toContain('planner/external (runtime-registered)');
    expect(threadObservationBrief(facts)).toContain('ratio=0.8');
    expect(facts.acquisition).toBe('supplied-snapshots-only');
  });
  it('stale: retains last reported facts without actionable current ratio', () => {
    const input = snapshot();
    input.context!.turns[0].payload.tokenUsage.updatedAt = '2030-01-01T11:00:00Z';
    expect(projectThreadObservation(input).context).toMatchObject({ freshness: 'stale', actionableFillRatio: null });
  });
  it('missing telemetry is unknown', () => {
    const input = snapshot(); input.context = null;
    expect(projectThreadObservation(input).context).toMatchObject({ fidelity: 'unknown', remaining: null });
  });
  it.each([
    { name: 'schema incompatible', change: { schemaSupported: false }, reason: 'schema-incompatible' },
    { name: 'unsupported provider', change: { supported: false }, reason: 'unsupported provider' },
    { name: 'replaced provider', change: { activeProviderThreadId: 'provider-B' }, reason: 'active native binding' },
    { name: 'compaction without new telemetry', change: { compactionObservedAt: '2030-01-01T11:59:55Z' }, reason: 'invalidated by compaction' },
  ])('$name leaves occupancy unknown', ({ change, reason }) => {
    const input = snapshot(); Object.assign(input.context!, change);
    const facts = projectThreadObservation(input).context;
    expect(facts).toMatchObject({ fidelity: 'unknown', maxTokens: null });
    expect(facts.reason).toContain(reason);
  });
  it('new postcompaction telemetry permits a decrease', () => {
    const input = snapshot(); input.context!.compactionObservedAt = '2030-01-01T11:59:40Z';
    input.context!.turns[0].payload.tokenUsage.usedTokens = 20;
    expect(projectThreadObservation(input).context).toMatchObject({ remaining: 80, fillRatio: 0.2 });
  });
  it('absent compaction marker promises only last reported occupancy', () => {
    expect(projectThreadObservation(snapshot()).context.reason).toContain('no postcompaction guarantee');
  });
});

describe('research DATA queue cases through production projection', () => {
  it('empty visible queue has no inferred total or oldest item', () => {
    expect(projectThreadObservation(snapshot()).queue).toMatchObject({ visibleQueuedCount: 0,
      queuedCount: null, oldestAgeMs: null, countFidelity: 'observed-visible-list' });
  });
  it('partial page reports lower bound and unknown age', () => {
    const input = snapshot(); input.queue!.pages = [{ items: [{ queuedRunId: 'q1' }], nextCursor: 10 }];
    expect(projectThreadObservation(input).queue).toMatchObject({ visibleQueuedCount: 1,
      queuedCount: null, oldestAgeMs: null, countFidelity: 'lower-bound' });
  });
  it('timestamp join is explicitly non-atomic and means since run request', () => {
    const input = snapshot(); input.queue!.pages[0].items = [{ queuedRunId: 'q1' }];
    input.runtime!.recentRuns = [{ runId: 'q1', status: 'queued', requestedAt: '2030-01-01T11:59:00Z' }];
    expect(projectThreadObservation(input).queue).toMatchObject({ oldestAgeMs: 60000,
      ageMeaning: 'since run request; non-atomic visible-list join' });
  });
  it('uses request time from the queue projection even when runtime metadata is unavailable', () => {
    const input = snapshot();
    input.runtime = null;
    input.queue!.source = 'T3 Orchestrator V2';
    input.queue!.pages[0].items = [{ queuedRunId: 'q1', requestedAt: '2030-01-01T11:59:00Z' }];
    expect(projectThreadObservation(input).queue).toMatchObject({ queuedCount: 1, oldestAgeMs: 60000,
      ageMeaning: 'since run request in the observed T3 projection' });
  });
  it.each([
    { questions: ['question-A'], execution: 'awaiting-input' },
    { questions: [], execution: 'runtime-request-wait-unclassified' },
  ])('runtime request with $questions keeps approvals unknown', ({ questions, execution }) => {
    const input = snapshot(); input.questions!.requestIds = questions;
    input.runtime!.thread.pendingRequestCount = 1;
    expect(projectThreadObservation(input).queue.runtime).toMatchObject({ execution, approvalState: 'unknown' });
  });
  it('active execution does not prove productive progress', () => {
    const input = snapshot(); input.runtime!.thread.activeRunId = 'r1';
    expect(projectThreadObservation(input).queue.runtime).toMatchObject({ execution: 'active-run', productiveExecution: 'unknown' });
  });
  it('background work is distinct from overload', () => {
    const input = snapshot(); input.runtime!.thread.pendingBackgroundTasks = [{ taskId: 'bg1', kind: 'command' }];
    expect(projectThreadObservation(input).queue.runtime).toMatchObject({ execution: 'background-wait', backgroundTaskCount: 1 });
  });
  it('critical queued advisory requires explicit authority, priority and deadline', () => {
    const input = snapshot(); input.runtime!.thread.activeRunId = 'r1';
    input.queue!.pages[0].items = [{ queuedRunId: 'q1' }];
    input.control = { queuedRunId: 'q1', priority: 'urgent-control', critical: true,
      deadline: '2030-01-01T12:01:00Z', authority: 'explicit control authority' };
    const facts = projectThreadObservation(input);
    expect(facts.queue.recommendation).toContain('deadline=2030-01-01T12:01:00Z');
    expect(facts.queue.automaticAction).toBeNull();
    input.control.critical = false;
    expect(projectThreadObservation(input).queue.recommendation).toBeNull();
  });
});
