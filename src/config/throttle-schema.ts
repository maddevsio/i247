import { percentScale } from '../model/percent.js';
import { z } from 'zod';

const percentage = z.number().min(0).max(percentScale);
const level = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_-]*$/).describe("Stable identifier."),
  belowPercent: percentage.describe("Remaining quota percentage that enters this level."),
  recoverPercent: percentage.describe("Remaining quota percentage that exits this level."),
  strategy: z.enum(['notify', 'narrow', 'stop']).default('notify').describe("Notify by default; narrow is opt-in, stop is for exhaustion."),
  maxImplementers: z.int().positive().optional().describe("Implementer cap required for narrow strategy."),
}).refine(value => value.recoverPercent > value.belowPercent, 'Recovery must exceed entry threshold')
  .refine(value => value.strategy === 'narrow' ? value.maxImplementers !== undefined : value.maxImplementers === undefined, 'Only narrow requires maxImplementers');
const thresholds = z.array(level).min(1)
  .refine(values => new Set(values.map(value => value.id)).size === values.length, 'Threshold IDs must be unique')
  .refine(values => values.every((value, index) => index === 0 || value.belowPercent < values[index - 1].belowPercent), 'Thresholds must descend').meta({ operational: true });
const remedies = z.array(z.enum(['credits', 'reset', 'notify', 'narrow', 'stop'])).min(1)
  .refine(values => new Set(values).size === values.length, 'Remedies must be unique')
  .refine(values => values.every((value, index) => !['notify', 'narrow', 'stop'].includes(value) || index === values.length - 1), 'Terminal remedy must be last');
const resetOptions = { onThreshold: remedies.optional().meta({ operational: true }).describe("Ordered explicit remedies; unavailable remedies fall back to the threshold strategy."), keepResets: z.int().nonnegative().optional().meta({ operational: true }).describe("Banked reset reserve; defaults to 1."), maxPerWindow: z.int().positive().optional().meta({ operational: true }).describe("Maximum resets per quota window; defaults to 1.") };
const window = z.strictObject({ windowMinutes: z.int().positive().describe("Observed quota window duration in minutes."), thresholds, ...resetOptions });
const provider = z.strictObject({
  ...resetOptions,
  spendCredits: z.boolean().default(false).meta({ operational: true }).describe("Legacy visibility-only provider credit policy; onThreshold takes precedence."),
  windows: z.array(window).min(1).refine(values => new Set(values.map(value => value.windowMinutes)).size === values.length, 'Windows must be unique').meta({ operational: true }).describe("Whole-array provider quota window policy."),
});
export const throttleSchema = z.strictObject({
  providers: z.partialRecord(z.enum(['codex', 'claude', 'opencode', 'kimi', 'cursor', 'antigravity']), provider).default({}).describe("Per-provider throttle rules."),
  github: z.strictObject({ core: z.strictObject({ thresholds }).optional().describe("REST core threshold policy."), graphql: z.strictObject({ thresholds }).optional().describe("GraphQL primary-point threshold policy.") }).default({}).describe("GitHub capacity policy."),
});
export type ThrottleConfig = z.infer<typeof throttleSchema>;
export type ThrottleLevel = z.infer<typeof level>;

const throttleReasonSchema = z.object({
  key: z.string(), bucket: z.string(), rule: z.string(), strategy: z.enum(['notify', 'narrow', 'stop', 'reset']),
  selectedRemedy: z.string().optional(), skippedRemedies: z.array(z.string()).optional(),
  bankedResets: z.int().nonnegative().nullable().optional(),
  cap: z.int().positive().nullable(), remaining: percentage.nullable(),
  below: percentage, reset: z.iso.datetime().nullable(), observedAt: z.iso.datetime().nullable(),
  freshness: z.enum(['fresh', 'last_known', 'unknown']), visibilityOnly: z.boolean(),
  binding: z.string().nullable(),
  affectedRoles: z.array(z.string()).optional(),
  displayRoutes: z.record(z.string(), z.string()).optional(),
});
export const throttleReasonsSchema = z.array(throttleReasonSchema);
export type ThrottleReason = z.infer<typeof throttleReasonSchema>;
export type ThrottleStatus = {
  mode: 'normal' | 'narrow' | 'stop'; maxImplementers: number | null;
  reasons: ThrottleReason[]; unknown: string[];
  resetOperations?: { provider: string; outcome: string }[];
};
