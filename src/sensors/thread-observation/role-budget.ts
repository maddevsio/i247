import { contextFacts } from './context.js';
import { readContextSnapshot } from './context-reader.js';

export function readRoleContextBudget(role: string, threadId: string, budget: { workTokens: number; reserveTokens: number; freshMs: number; sourcePath: string }) {
  const source = budget.sourcePath ? readContextSnapshot(budget.sourcePath, threadId)
    : { context: null, reason: 'The configured T3 telemetry environment variable is unset or blank' };
  const reading = contextFacts({
    subject: { role, instance: role, threadId, bindingSource: 'T3 management role thread' },
    now: new Date().toISOString(), freshMs: budget.freshMs, context: source.context,
    runtime: null, queue: null, questions: null, control: null,
  });
  const { freshness, remaining, ageMs, observedAt } = reading;
  let reason = source.context ? reading.reason : source.reason;
  if (freshness === 'stale') reason = 'Provider context snapshot exceeded the freshness limit';
  return {
    freshness, remaining, ageMs, observedAt, source: reading.source, reason,
    workTokens: budget.workTokens, reserveTokens: budget.reserveTokens,
    pause: reading.actionableFillRatio !== null && remaining !== null && remaining < budget.workTokens + budget.reserveTokens,
  };
}
