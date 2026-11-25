import { observationInput } from './input.js';
import { contextFacts } from './context.js';
import { queueFacts } from './queue.js';

/** Project supplied verified snapshots; acquisition capability belongs to the owning reader. */
export function projectThreadObservation(raw: unknown, livePointRead = false) {
  const input = observationInput.parse(raw);
  if (!Number.isFinite(Date.parse(input.now))) throw new Error('invalid observation clock');
  return { subject: input.subject, collectedAt: input.now, acquisition: 'supplied-snapshots-only',
    context: { ...contextFacts(input), source: input.context?.source ?? 'provider-last-turn',
      provider: input.context?.provider ?? null,
      activeProviderThreadId: input.context?.activeProviderThreadId ?? null,
      nativeThreadId: input.context?.nativeThreadId ?? null }, queue: queueFacts(input, livePointRead) };
}

function value(value: unknown) { return value ?? 'unknown'; }

export function threadObservationBrief(facts: ReturnType<typeof projectThreadObservation>): string {
  const { subject, context, queue } = facts;
  return `${subject.role}/${subject.instance} (${subject.bindingSource}) at ${facts.collectedAt}: `
    + `context ${value(context.usedTokens)}/${value(context.maxTokens)}, `
    + `ratio=${value(context.fillRatio)}, remaining=${value(context.remaining)}; `
    + `${context.source}, ${context.fidelity}, ${context.freshness}, source time=${value(context.observedAt)}; ${context.reason}. `
    + `Queue visible=${value(queue.visibleQueuedCount)}, total=${value(queue.queuedCount)}, ${queue.countFidelity}, complete=${queue.complete}; `
    + `${queue.source}, ${queue.freshness}, source time=${value(queue.observedAt)}, oldest request age=${value(queue.oldestAgeMs)}ms (${queue.ageMeaning}). `
    + `Runtime source=${value(queue.runtime?.source)}, receipt=${value(queue.runtime?.observedAt)}, freshness=${value(queue.runtime?.freshness)}, execution=${value(queue.runtime?.execution)}, productive progress=unknown, approvals=unknown, `
    + `runtime requests=${value(queue.runtime?.pendingRuntimeRequests)}, background=${value(queue.runtime?.backgroundTaskCount)}. `
    + `Acquisition=${facts.acquisition}. ${queue.recommendation ?? ''}`;
}
