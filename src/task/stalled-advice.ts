import type { z } from 'zod';
import { stalledAdviceSchema } from '../config/config.js';

type Counts = { ownReturns: number; externalReturns: number; ageHours: number };
type Limits = { ownReturns: number; externalReturns: number; afterHours: number };

/** Advice consumes the existing detector result and never changes detection or performs an action. */
export function stalledAdvice(counts: Counts, active: boolean, limits: Limits, configured?: z.input<typeof stalledAdviceSchema>) {
  const policy = stalledAdviceSchema.parse(configured ?? {});
  if (!active || !policy.enabled) return null;
  const selected = policy.rules.reduce<NonNullable<z.infer<typeof stalledAdviceSchema>['rules']>[number] | null>((best, candidate) =>
    counts[candidate.metric] >= candidate.at && (!best || candidate.level > best.level) ? candidate : best, null);
  if (selected || policy.rules.length) return selected;
  if (counts.ownReturns >= limits.ownReturns) return { level: 0, metric: 'ownReturns' as const, at: limits.ownReturns, action: 'Inspect the recurring defect before the next submission.' };
  if (counts.externalReturns >= limits.externalReturns) return { level: 0, metric: 'externalReturns' as const, at: limits.externalReturns, action: 'Resolve the dependency or ownership conflict before the next submission.' };
  return { level: 0, metric: 'ageHours' as const, at: limits.afterHours, action: 'Identify the remaining user outcome and remove unnecessary scope.' };
}
