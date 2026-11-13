import { z } from 'zod';

const percentage = z.number().min(0).max(100);
const level = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  belowPercent: percentage,
  recoverPercent: percentage,
  strategy: z.enum(['narrow', 'stop']),
  maxImplementers: z.number().int().positive().optional(),
}).refine(value => value.recoverPercent > value.belowPercent, 'Recovery must exceed entry threshold')
  .refine(value => value.strategy === 'narrow' ? value.maxImplementers !== undefined : value.maxImplementers === undefined, 'Only narrow requires maxImplementers');
const thresholds = z.array(level).min(1)
  .refine(values => new Set(values.map(value => value.id)).size === values.length, 'Threshold IDs must be unique')
  .refine(values => values.every((value, index) => index === 0 || value.belowPercent < values[index - 1].belowPercent), 'Thresholds must descend').meta({ operational: true });
const remedies = z.array(z.enum(['credits', 'reset', 'narrow', 'stop'])).min(1)
  .refine(values => new Set(values).size === values.length, 'Remedies must be unique')
  .refine(values => values.every((value, index) => !['narrow', 'stop'].includes(value) || index === values.length - 1), 'Restrictive remedy must be last')
  .refine(values => !values.includes('reset') || ['narrow', 'stop'].includes(values[values.length - 1]), 'Reset requires a restrictive fallback');
const resetOptions = { onThreshold: remedies.optional().meta({ operational: true }), keepResets: z.number().int().nonnegative().optional().meta({ operational: true }), maxPerWindow: z.number().int().positive().optional().meta({ operational: true }) };
const window = z.strictObject({ windowMinutes: z.number().int().positive(), thresholds, ...resetOptions });
const provider = z.strictObject({
  ...resetOptions,
  spendCredits: z.boolean().default(false).meta({ operational: true }),
  windows: z.array(window).min(1).refine(values => new Set(values.map(value => value.windowMinutes)).size === values.length, 'Windows must be unique').meta({ operational: true }),
});
export const throttleSchema = z.strictObject({
  providers: z.partialRecord(z.enum(['codex', 'claude', 'opencode', 'kimi']), provider).default({}),
  github: z.strictObject({ core: z.strictObject({ thresholds }).optional(), graphql: z.strictObject({ thresholds }).optional() }).default({}),
});
export type ThrottleConfig = z.infer<typeof throttleSchema>;
export type ThrottleLevel = z.infer<typeof level>;

export const throttleReasonSchema = z.object({
  key: z.string(), bucket: z.string(), rule: z.string(), strategy: z.enum(['narrow', 'stop', 'reset']),
  bankedResets: z.number().int().nonnegative().nullable().optional(),
  cap: z.number().int().positive().nullable(), remaining: percentage.nullable(),
  below: percentage, reset: z.iso.datetime().nullable(), observedAt: z.iso.datetime().nullable(),
  freshness: z.enum(['fresh', 'last_known', 'unknown']), visibilityOnly: z.boolean(),
  binding: z.string().nullable(),
});
export type ThrottleReason = z.infer<typeof throttleReasonSchema>;
export type ThrottleStatus = {
  mode: 'normal' | 'narrow' | 'stop'; maxImplementers: number | null;
  reasons: ThrottleReason[]; unknown: string[];
  resetOperations?: { provider: string; outcome: string }[];
};
