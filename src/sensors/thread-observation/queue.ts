import { observationAge, type ObservationInput } from './input.js';

function fresh(timestamp: string, input: ObservationInput, livePointRead = false) {
  const age = observationAge(timestamp, input.now);
  return age !== null && (livePointRead || age <= input.freshMs);
}

function executionState(thread: NonNullable<ObservationInput['runtime']>['thread'], inputWait: boolean | null) {
  let execution = thread.activeRunId ? 'active-run' : thread.status;
  if (thread.pendingBackgroundTasks?.length && !thread.activeRunId) execution = 'background-wait';
  if (thread.blockedOnThreadWait) execution = 'thread-wait';
  if (thread.pendingRequestCount > 0) execution = 'runtime-request-wait-unclassified';
  if (inputWait) execution = 'awaiting-input';
  return execution;
}

function runtimeFacts(input: ObservationInput, livePointRead: boolean) {
  const runtime = input.runtime;
  if (!runtime || runtime.thread.threadId !== input.subject.threadId || !fresh(runtime.observedAt, input, livePointRead)) return null;
  const thread = runtime.thread;
  const questions = input.questions;
  const inputWait = questions && questions.threadId === thread.threadId && fresh(questions.observedAt, input)
    ? questions.requestIds.length > 0 : null;
  return { source: runtime.source ?? 'T3 MCP supplied snapshots', freshness: 'fresh-by-age',
    providerInstanceId: thread.providerInstanceId ?? null, model: thread.model ?? null,
    observedAt: runtime.observedAt, activeRunId: thread.activeRunId, latestRunId: thread.latestRunId ?? null, status: thread.status,
    pendingRuntimeRequests: thread.pendingRequestCount, inputWait, approvalState: 'unknown',
    backgroundTaskCount: thread.pendingBackgroundTasks?.length ?? null,
    blockedOnThreadWait: thread.blockedOnThreadWait, execution: executionState(thread, inputWait), productiveExecution: 'unknown' };
}

function oldestAge(input: ObservationInput, ids: string[], runtime: ReturnType<typeof runtimeFacts>): number | null {
  const requested = new Map(input.queue!.pages.flatMap(page => page.items.map(item => [item.queuedRunId, item.requestedAt] as const)));
  const recentRuns = runtime ? input.runtime!.recentRuns : [];
  const ages = ids.map(id => {
    const timestamp = requested.get(id) ?? recentRuns.find(run => run.runId === id && run.status === 'queued')?.requestedAt;
    return timestamp ? observationAge(timestamp, input.now) : null;
  });
  return ages.every(age => age !== null) ? Math.max(...ages) : null;
}

function recommendation(input: ObservationInput, ids: string[], activeRunId: string | null) {
  const control = input.control;
  const deadlineAge = control ? Date.parse(control.deadline) - Date.parse(input.now) : NaN;
  const recommend = control && control.critical && control.authority && Number.isFinite(deadlineAge)
    && activeRunId && ids.includes(control.queuedRunId);
  return recommend ? `Owning coordinator assesses critical control priority=${control.priority}, deadline=${control.deadline}, authority=${control.authority}` : null;
}

function completePages(queue: NonNullable<ObservationInput['queue']>) {
  return Boolean(queue.startsAtBeginning && queue.pages.length && queue.pages.at(-1)!.nextCursor === null
    && queue.pages.slice(0, -1).every(page => page.nextCursor !== null));
}

function observedQueue(input: ObservationInput, livePointRead: boolean) {
  const queue = input.queue;
  if (!queue) return { ids: [], complete: false, total: null, source: 'unknown', observedAt: null };
  const valid = queue.threadId === input.subject.threadId && fresh(queue.observedAt, input, livePointRead);
  const ids = valid ? [...new Set(queue.pages.flatMap(page => page.items.map(item => item.queuedRunId)))] : [];
  const complete = Boolean(valid && completePages(queue));
  const total = complete && queue.source ? ids.length : null;
  return { ids, complete, total, source: queue.source ?? 'T3 MCP supplied snapshots', observedAt: valid ? queue.observedAt : null };
}

function countFidelity(queue: ReturnType<typeof observedQueue>) {
  if (queue.observedAt === null) return 'unknown';
  if (queue.total !== null) return 'observed-total';
  return queue.complete ? 'observed-visible-list' : 'lower-bound';
}

export function queueFacts(input: ObservationInput, livePointRead: boolean) {
  const runtime = runtimeFacts(input, livePointRead);
  const queue = observedQueue(input, livePointRead);
  const { ids, complete, source, observedAt } = queue;
  const ageMs = complete && ids.length ? oldestAge(input, ids, runtime) : null;
  return { source, observedAt,
    freshness: observedAt ? 'fresh-by-age' : 'unknown', fidelity: observedAt ? 'observed' : 'unknown',
    countFidelity: countFidelity(queue),
    visibleQueuedCount: observedAt ? ids.length : null, queuedCount: queue.total, complete,
    oldestAgeMs: ageMs, ageMeaning: queue.total === null ? 'since run request; non-atomic visible-list join' : 'since run request in the observed T3 projection',
    runtime, recommendation: recommendation(input, ids, runtime?.activeRunId ?? null),
    automaticAction: null };
}
