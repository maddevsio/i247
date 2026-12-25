import { percentScale } from '../model/percent.js';
import type { CapacitySnapshot } from '../capacity/schema.js';
import type { ThrottleBucket } from './evaluate.js';
import type { ThrottleConfig } from '../config/throttle-schema.js';
import { aggregateThrottleWindows } from './windows.js';

type Quota = CapacitySnapshot['products'][number]['quota'];
type WindowRule = NonNullable<ThrottleConfig['providers']['codex']>['windows'][number];

/** Anonymous matching pools are conservative; no provider or model routing is inferred. */
export function throttleBuckets(policy: ThrottleConfig, snapshot: CapacitySnapshot, freshMs: number, now: number, observedAt = now): ThrottleBucket[] {
  const buckets: ThrottleBucket[] = [];
  for (const [name, provider] of Object.entries(policy.providers)) {
    const quota = snapshot.source === 'ade' ? undefined : snapshot.products.find(product => product.product === name)?.quota;
    for (const rule of provider.windows) buckets.push(providerBucket(name, provider, rule, quota, freshMs, now));
  }
  for (const [name, rule] of Object.entries(policy.github)) {
    const quota = name === 'core' ? snapshot.github : snapshot.githubGraphql;
    buckets.push(githubBucket(name, rule.thresholds, quota, now, now >= observedAt && now - observedAt <= freshMs, observedAt));
  }
  return buckets;
}

export function providerBucket(name: string, provider: NonNullable<ThrottleConfig['providers']['codex']>, rule: WindowRule, quota: Quota | undefined, freshMs: number, now: number): ThrottleBucket {
  const windows = quota?.pools.flatMap(pool => pool.windows).filter(window => window.window_minutes === rule.windowMinutes);
  const aggregate = aggregateThrottleWindows(windows ?? [], now);
  const fresh = quota?.status === 'available' && quota.freshness !== 'last_known' && recent(quota.observed_at, freshMs, now);
  const order = rule.onThreshold ?? provider.onThreshold;
  const remedy = order ? providerRemedy(name, provider, rule, quota, fresh, order) : undefined;
  return { key: name + '/' + rule.windowMinutes, levels: rule.thresholds, visibilityOnly: !order && provider.spendCredits,
    ...(remedy ? { remedy } : {}),
    fresh: fresh && aggregate.remaining !== null, ...aggregate, observedAt: quota?.observed_at ?? null };
}

function githubBucket(name: string, levels: ThrottleBucket['levels'], quota: CapacitySnapshot['github'], now: number, recent: boolean, observedAt: number): ThrottleBucket {
  return { key: 'github/' + name, levels, visibilityOnly: false,
    fresh: recent && quota != null && quota.limit > 0 && Date.parse(quota.resets_at) > now,
    remaining: quota && quota.limit > 0 ? Math.max(0, Math.min(percentScale, quota.remaining / quota.limit * percentScale)) : null,
    reset: quota?.resets_at ?? null, observedAt: new Date(observedAt).toISOString() };
}

function recent(observed: string | null, freshMs: number, now: number) {
  return observed !== null && Date.parse(observed) <= now && now - Date.parse(observed) <= freshMs;
}

function providerRemedy(name: string, provider: NonNullable<ThrottleConfig['providers']['codex']>, rule: WindowRule, quota: Quota | undefined, fresh: boolean, order: NonNullable<WindowRule['onThreshold']>) {
  // ADE account attribution does not establish an explicit reset ledger key.
  const ade = quota?.source === 'orca.account_list' || quota?.source === 't3.provider_snapshot';
  return { order, max: rule.maxPerWindow ?? provider.maxPerWindow ?? 1, resets: quota?.resets?.available_count ?? null, usable: !ade && ['codex', 'claude'].includes(name) && fresh,
    keep: rule.keepResets ?? provider.keepResets ?? 1, credits: creditAvailable(quota) && fresh };
}

function creditAvailable(quota: Quota | undefined) {
  return quota?.pools.some(pool => pool.credits?.unlimited === true || pool.credits?.has_credits === true && (pool.credits.balance == null || pool.credits.balance > 0)) ?? false;
}
