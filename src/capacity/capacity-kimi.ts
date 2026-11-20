import { quotaWindowLimit, quotaWindowDurationLimitMinutes } from './capacity-schema.js';
import { maxFourDigitEpochSeconds, millisecondsPerSecond, secondsPerMinute } from '../model/time-units.js';
import { defaultPolicy } from '../config/policy.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { quotaHistory } from './capacity-history.js';
import * as usageIO from './capacity-io.js';
import { failedQuota, quotaReason, observedQuota, quotaWindow, QuotaFailure, type ProductQuota } from './capacity-quota.js';

const maxWindowSeconds = quotaWindowDurationLimitMinutes * secondsPerMinute;
const providerUsedRatioLimit = 10;
const providerLimitEntryLimit = 16;
const maxCounterUnits = 9_007_199_254_740_992;
const percentageScale = 100;
const credentialExpiryGraceMs = 30_000;

const object = z.record(z.string(), z.unknown());
const seconds = z.int().min(1).max(maxWindowSeconds);
const units = new Map(Object.entries({ second: 1, minute: 60, hour: 3600, day: 86400 }));
const knownMinutes: Record<string, number> = { limit_5h: 300, limit_7d: 10080 };
const credentialSchema = z.object({ access_token: usageIO.quotaToken, expires_at: z.number().max(maxFourDigitEpochSeconds).nullish() });
const usageSchema = z.object({ usages: z.record(z.string().regex(/^limit_[a-z0-9_]{1,16}$/), z.object({ used_ratio: z.number().min(0).max(providerUsedRatioLimit), reset_time: usageIO.quotaReset })).nullish(), usage: z.unknown().optional(), limits: z.array(object).max(providerLimitEntryLimit).nullish() });

const budgetLimitSchema = z.int().min(1).max(maxCounterUnits);
const budgetUnitsSchema = z.int().min(0).max(maxCounterUnits);

type Window = ProductQuota['quota']['pools'][number]['windows'][number];
type Shape = { key: string; minutes: number | null };
function shape(raw: unknown): Shape | null {
  const input = object.safeParse(raw);
  if (!input.success) return null;
  const unit = input.data.timeUnit ?? input.data.unit;
  const duration = seconds.safeParse(input.data.duration);
  const multiplier = typeof unit === 'string' ? units.get(unit.toLowerCase().replace(/^time_unit_/, '')) : undefined;
  if (!duration.success || multiplier === undefined) return null;
  const count = duration.data * multiplier;
  if (count > maxWindowSeconds) return null;
  return { key: `${count}s`, minutes: count % secondsPerMinute === 0 ? count / secondsPerMinute : null };
}
function accountShape(raw: unknown): Shape {
  const input = object.safeParse(raw);
  if (input.success) {
    for (const key of ['limit_window_seconds', 'reset_after_seconds']) {
      const duration = seconds.safeParse(input.data[key]);
      if (duration.success) return { key: `${duration.data}s`, minutes: duration.data % secondsPerMinute === 0 ? duration.data / secondsPerMinute : null };
    }
    const window = shape(input.data.window);
    if (window) return window;
  }
  return { key: '604800s', minutes: 10080 };
}
function legacyWindow(raw: unknown, shape: Shape): Window | null {
  const input = object.safeParse(raw);
  if (!input.success) return null;
  const limit = budgetLimitSchema.safeParse(input.data.limit ?? input.data.limit_units);
  if (!limit.success) return null;
  const remaining = budgetUnitsSchema.safeParse(input.data.remaining ?? input.data.remaining_units);
  const used = budgetUnitsSchema.safeParse(input.data.used);
  if (!remaining.success && (!used.success || used.data > limit.data)) return null;
  const left = remaining.success ? remaining.data : limit.data - used.data!;
  let reset: string | null = null;
  for (const key of ['reset_at', 'resetAt', 'resetTime']) {
    const parsed = usageIO.quotaReset.safeParse(input.data[key]);
    if (!parsed.success) return null;
    if (parsed.data != null) { reset = parsed.data; break; }
  }
  return quotaWindow(shape.minutes, percentageScale * (limit.data - Math.min(left, limit.data)) / limit.data, reset);
}
function kimiWindows(raw: unknown): Window[] {
  const input = usageSchema.parse(raw);
  const windows = new Map<string, Window>();
  for (const [key, value] of Object.entries(input.usages ?? {})) {
    const minutes = knownMinutes[key] ?? null;
    const label = minutes === null ? key : `${minutes * secondsPerMinute}s`;
    windows.set(label, quotaWindow(minutes, value.used_ratio * percentageScale, value.reset_time ?? null));
  }
  const append = (raw: unknown, shape: Shape) => {
    const window = legacyWindow(raw, shape);
    if (window && !windows.has(shape.key)) windows.set(shape.key, window);
  };
  append(input.usage, accountShape(input.usage));
  for (const limit of input.limits ?? []) {
    const window = shape(limit.window);
    if (window) append(limit.detail, window);
  }
  if (windows.size === 0 || windows.size > quotaWindowLimit) throw new QuotaFailure('invalid_response');
  return [...windows.values()];
}

function kimiIdentity(): { token: string; source: 'kimi.code_usages' | 'kimi.code_usages_api_key'; identity: string } {
  const credential = credentialSchema.parse(usageIO.readQuotaJson(join(homedir(), '.kimi-code', 'credentials', 'kimi-code.json')));
  const expired = credential.expires_at != null && credential.expires_at * millisecondsPerSecond <= Date.now() + credentialExpiryGraceMs;
  const token = expired ? usageIO.quotaToken.safeParse(process.env.KIMI_API_KEY) : usageIO.quotaToken.safeParse(credential.access_token);
  if (!token.success) throw new QuotaFailure('token_expired');
  const source = expired ? 'kimi.code_usages_api_key' : 'kimi.code_usages';
  return { token: token.data, source, identity: source + '\0' + token.data };
}

export async function collectKimi(historyMs = defaultPolicy.capacityHistoryMs): Promise<ProductQuota> {
  try {
    const { token, source, identity } = kimiIdentity();
    const quota = await quotaHistory('kimi', identity, async () => {
      const windows = kimiWindows(await usageIO.readQuotaUsage('kimi', token));
      return observedQuota(source, [{ windows }], null);
    }, () => kimiIdentity().identity, historyMs);
    return { product: 'kimi', quota };
  } catch (error) {
    return { product: 'kimi', quota: failedQuota(quotaReason(error)) };
  }
}
