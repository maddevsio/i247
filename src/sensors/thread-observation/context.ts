import { observationAge, type ObservationInput } from './input.js';

function unknown(reason: string) {
  return { providerTurnId: null, nativeTurnId: null, attemptId: null, rootNodeId: null, runId: null, source: 'provider-last-turn', fidelity: 'unknown', freshness: 'unknown', reason,
    observedAt: null, ageMs: null, usedTokens: null, maxTokens: null,
    remaining: null, fillRatio: null, actionableFillRatio: null };
}

function matchingTurn(input: ObservationInput) {
  const context = input.context!;
  return context.turns.filter(turn => {
    if (turn.threadId !== input.subject.threadId || turn.providerThreadId !== context.activeProviderThreadId
      || turn.nativeThreadId !== context.nativeThreadId) return false;
    const attempt = context.attempts.find(item => item.attemptId === turn.attemptId);
    return attempt && attempt.threadId === turn.threadId && attempt.providerThreadId === turn.providerThreadId
      && attempt.nativeThreadId === turn.nativeThreadId && attempt.rootNodeId === turn.rootNodeId
      && attempt.runId === turn.runId && context.runs.some(run => run.runId === turn.runId && run.threadId === turn.threadId);
  }).filter(turn => observationAge(turn.payload.tokenUsage.updatedAt, input.now) !== null)
    .sort((a, b) => Date.parse(b.payload.tokenUsage.updatedAt) - Date.parse(a.payload.tokenUsage.updatedAt))[0];
}

function capacity(usage: { usedTokens: number; maxTokens: number | null }) {
  const validLimit = usage.maxTokens !== null && Number.isFinite(usage.maxTokens) && usage.maxTokens > 0;
  const fillRatio = validLimit ? usage.usedTokens / usage.maxTokens! : null;
  const inRange = fillRatio !== null && fillRatio <= 1;
  return { fillRatio, inRange };
}

/** Project only verified provider snapshots; never acquire provider data here. */
export function contextFacts(input: ObservationInput) {
  const context = input.context;
  if (!context) return unknown('missing telemetry');
  if (!context.supported) return unknown('unsupported provider');
  if (!context.schemaSupported) return unknown('schema-incompatible');
  const turn = matchingTurn(input);
  if (!turn) return unknown('missing valid telemetry for active native binding and owning run');
  const usage = turn.payload.tokenUsage;
  if (context.compactionObservedAt !== null) {
    const compactionAge = observationAge(context.compactionObservedAt, input.now);
    if (compactionAge === null || Date.parse(usage.updatedAt) <= Date.parse(context.compactionObservedAt)) {
      return unknown('invalidated by compaction; new telemetry required');
    }
  }
  const ageMs = observationAge(usage.updatedAt, input.now)!;
  const freshness = ageMs <= input.freshMs ? 'fresh-by-age' : 'stale';
  const { fillRatio, inRange } = capacity(usage);
  return { providerTurnId: turn.providerTurnId ?? null, nativeTurnId: turn.nativeTurnId ?? null,
    attemptId: turn.attemptId, rootNodeId: turn.rootNodeId, runId: turn.runId, source: context.source, fidelity: 'observed', freshness,
    reason: inRange ? 'last reported occupancy; no postcompaction guarantee' : 'invalid limit or out-of-range usage',
    observedAt: usage.updatedAt, ageMs, usedTokens: usage.usedTokens, maxTokens: usage.maxTokens,
    remaining: inRange ? usage.maxTokens! - usage.usedTokens : null, fillRatio,
    actionableFillRatio: freshness === 'fresh-by-age' && inRange ? fillRatio : null };
}
