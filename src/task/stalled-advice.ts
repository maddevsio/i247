import { z } from 'zod';

const rule = z.strictObject({
  level: z.number().int().positive().safe().describe('Higher levels take precedence; ties use configuration order.'),
  metric: z.enum(['ageHours', 'ownReturns', 'externalReturns']),
  at: z.number().positive().finite().describe('Inclusive threshold; age is hours since assignment or latest triage.'),
  action: z.string().trim().min(1).max(180).regex(/^[^\r\n]+$/, 'Use one short action sentence.'),
}).refine(value => value.metric === 'ageHours' || Number.isSafeInteger(value.at), 'Return thresholds must be positive safe integers.');

/** Kept beside the pure evaluator until the shared configuration writer hands off. */
export const stalledAdviceSchema = z.strictObject({
  enabled: z.boolean().default(true),
  rules: z.array(rule).default([]).refine(values => new Set(values.map(value => `${value.metric}:${value.at}`)).size === values.length,
    'Duplicate metric/threshold rules are ambiguous; keep one action per threshold.'),
});

type Counts = { ownReturns: number; externalReturns: number; ageHours: number };
type Limits = { ownReturns: number; externalReturns: number; afterHours: number };

/** Advice consumes the existing detector result and never changes detection or performs an action. */
export function stalledAdvice(counts: Counts, active: boolean, limits: Limits, configured?: z.input<typeof stalledAdviceSchema>) {
  const policy = stalledAdviceSchema.parse(configured ?? {});
  if (!active || !policy.enabled) return null;
  const selected = policy.rules.reduce<z.infer<typeof rule> | null>((best, candidate) =>
    counts[candidate.metric] >= candidate.at && (!best || candidate.level > best.level) ? candidate : best, null);
  if (selected || policy.rules.length) return selected;
  if (counts.ownReturns >= limits.ownReturns) return { level: 0, metric: 'ownReturns' as const, at: limits.ownReturns, action: 'Inspect the recurring defect before the next submission.' };
  if (counts.externalReturns >= limits.externalReturns) return { level: 0, metric: 'externalReturns' as const, at: limits.externalReturns, action: 'Resolve the dependency or ownership conflict before the next submission.' };
  return { level: 0, metric: 'ageHours' as const, at: limits.afterHours, action: 'Identify the remaining user outcome and remove unnecessary scope.' };
}
