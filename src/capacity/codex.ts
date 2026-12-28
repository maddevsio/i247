import { quotaPoolLimit, quotaResetExpiryLimit, quotaUsedPercentLimit, quotaWindowDurationLimitMinutes } from './schema.js';
import { maxFourDigitEpochSeconds, millisecondsPerSecond } from '../model/time-units.js';
import { z } from 'zod';
import { readCodexLimits } from './codex-session.js';
import { quotaHistory } from './history.js';
import { failedQuota, observedQuota, QuotaFailure, quotaReason, quotaWindow, type ProductQuota } from './quota.js';
import { defaultPolicy } from '../config/policy.js';

const balanceTextLimit = 64;

const windowSchema = z.object({ usedPercent: z.int().min(0).max(quotaUsedPercentLimit), windowDurationMins: z.int().positive().max(quotaWindowDurationLimitMinutes).nullish(), resetsAt: z.int().positive().max(maxFourDigitEpochSeconds).nullish() });
const balanceSchema = z.union([z.number(), z.string().max(balanceTextLimit).regex(/^\d+(?:\.\d+)?$/).transform(Number)]).pipe(z.number().nonnegative());
const resetsSchema = z.object({ availableCount: z.int().nonnegative().nullish(),
  credits: z.array(z.object({ status: z.string(), expiresAt: z.int().positive().max(maxFourDigitEpochSeconds).nullish() })).max(quotaResetExpiryLimit).nullish() });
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
  if (raw.length > quotaPoolLimit) throw new QuotaFailure('schema_mismatch');
  const pools = raw.map(pool => ({
    windows: [pool.primary, pool.secondary].filter(window => window != null).map(window => quotaWindow(window.windowDurationMins ?? null, window.usedPercent,
      window.resetsAt == null ? null : new Date(window.resetsAt * millisecondsPerSecond).toISOString())),
    credits: pool.credits == null ? null : { has_credits: pool.credits.hasCredits ?? null, unlimited: pool.credits.unlimited ?? null, balance: pool.credits.balance ?? null },
  }));
  const bank = limits.rateLimitResetCredits;
  const resets = bank == null ? null : { available_count: bank.availableCount ?? null,
    expires_at: (bank.credits ?? []).filter(credit => credit.status === 'available' && credit.expiresAt != null)
      .map(credit => new Date(credit.expiresAt! * millisecondsPerSecond).toISOString()).sort() };
  const hasPoolFacts = pools.some(pool => pool.windows.length || pool.credits?.balance != null
    || pool.credits?.has_credits != null || pool.credits?.unlimited === true);
  if (!hasPoolFacts && resets?.available_count == null && !resets?.expires_at.length) throw new QuotaFailure('schema_mismatch');
  return { ...observedQuota('codex.app_server.account_rate_limits_read', pools, limits.ordinaryUsageAllowed ?? null), resets };
}
