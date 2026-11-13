import { z } from 'zod';
import { readCodexLimits } from './capacity-codex-session.js';
import { quotaHistory } from './capacity-history.js';
import { failedQuota, observedQuota, QuotaFailure, quotaReason, quotaWindow, type ProductQuota } from './capacity-quota.js';
import { defaultPolicy } from '../config/policy.js';

const windowSchema = z.object({ usedPercent: z.number().int().min(0).max(1000), windowDurationMins: z.number().int().positive().max(5259600).nullish(), resetsAt: z.number().int().positive().max(253402300799).nullish() });
const balanceSchema = z.union([z.number(), z.string().max(64).regex(/^\d+(?:\.\d+)?$/).transform(Number)]).pipe(z.number().finite().nonnegative());
const resetsSchema = z.object({ availableCount: z.number().int().nonnegative().nullish(),
  credits: z.array(z.object({ status: z.string(), expiresAt: z.number().int().positive().max(253402300799).nullish() })).max(128).nullish() });
const poolSchema = z.object({
  primary: windowSchema.nullish(), secondary: windowSchema.nullish(),
  credits: z.object({ hasCredits: z.boolean().nullish(), unlimited: z.boolean().nullish(), balance: balanceSchema.nullish() }).nullish(),
});
const limitsSchema = z.object({ rateLimits: poolSchema, rateLimitsByLimitId: z.record(z.string(), poolSchema).nullish(), ordinaryUsageAllowed: z.boolean().nullish(), rateLimitResetCredits: resetsSchema.nullish() });

export async function collectCodex(historyMs = defaultPolicy.capacityHistoryMs): Promise<ProductQuota> {
  try {
    const reading = await readCodexLimits();
    const quota = await quotaHistory('codex', reading.identity, async () => {
      if (reading.failure) throw reading.failure;
      return codexQuota(reading.limits);
    }, undefined, historyMs);
    return { product: 'codex', quota };
  } catch (error) {
    return { product: 'codex', quota: failedQuota(quotaReason(error)) };
  }
}

/** Normalize a fresh app-server reading without account identifiers. */
export function codexQuota(rawLimits: unknown) {
  const limits = limitsSchema.parse(rawLimits);
  const raw = Object.values(limits.rateLimitsByLimitId ?? {});
  if (!raw.some(pool => JSON.stringify(pool) === JSON.stringify(limits.rateLimits))) raw.push(limits.rateLimits);
  if (raw.length > 32) throw new QuotaFailure('schema_mismatch');
  const pools = raw.map(pool => ({
    windows: [pool.primary, pool.secondary].filter(window => window != null).map(window => quotaWindow(window.windowDurationMins ?? null, window.usedPercent,
      window.resetsAt == null ? null : new Date(window.resetsAt * 1000).toISOString())),
    credits: pool.credits == null ? null : { has_credits: pool.credits.hasCredits ?? null, unlimited: pool.credits.unlimited ?? null, balance: pool.credits.balance ?? null },
  }));
  if (!pools.some(pool => pool.windows.length > 0)) throw new QuotaFailure('schema_mismatch');
  const resets = limits.rateLimitResetCredits;
  return { ...observedQuota('codex.app_server.account_rate_limits_read', pools, limits.ordinaryUsageAllowed ?? null),
    resets: resets == null ? null : { available_count: resets.availableCount ?? null,
      expires_at: (resets.credits ?? []).filter(credit => credit.status === 'available' && credit.expiresAt != null)
    .map(credit => new Date(credit.expiresAt! * 1000).toISOString()).sort() } };
}
