import type { CapacitySnapshot } from './capacity-schema.js';
import type { ThrottleBucket } from './throttle-evaluate.js';
import type { ThrottleConfig } from './throttle-schema.js';

type Quota = CapacitySnapshot['products'][number]['quota'];
type WindowRule = NonNullable<ThrottleConfig['providers']['codex']>['windows'][number];

/** Anonymous matching pools are conservative; no provider or model routing is inferred. */
export function throttleBuckets(policy: ThrottleConfig, snapshot: CapacitySnapshot, freshMs: number, now: number, observedAt = now): ThrottleBucket[] {
  const buckets: ThrottleBucket[] = [];
  for (const [name, provider] of Object.entries(policy.providers)) {
    const quota = snapshot.products.find(product => product.product === name)?.quota;
    for (const rule of provider.windows) buckets.push(providerBucket(name, provider.spendCredits, rule, quota, freshMs, now));
  }
  for (const [name, rule] of Object.entries(policy.github)) {
    const quota = name === 'core' ? snapshot.github : snapshot.githubGraphql;
    buckets.push(githubBucket(name, rule.thresholds, quota, now, now >= observedAt && now - observedAt <= freshMs, observedAt));
  }
  return buckets;
}

function providerBucket(name: string, visibilityOnly: boolean, rule: WindowRule, quota: Quota | undefined, freshMs: number, now: number): ThrottleBucket {
  const windows = quota?.pools.flatMap(pool => pool.windows).filter(window => window.window_minutes === rule.windowMinutes);
  const valid = windows?.filter(window => window.remaining_percent !== null && window.state !== 'expired_window' && (window.resets_at === null || Date.parse(window.resets_at) > now));
  const least = valid?.sort((a, b) => a.remaining_percent! - b.remaining_percent!)[0];
  const fresh = quota?.status === 'available' && quota.freshness !== 'last_known' && recent(quota.observed_at, freshMs, now);
  return { key: name + '/' + rule.windowMinutes, levels: rule.thresholds, visibilityOnly,
    fresh: fresh && least !== undefined, remaining: least?.remaining_percent ?? null,
    reset: least?.resets_at ?? null, observedAt: quota?.observed_at ?? null };
}

function githubBucket(name: string, levels: ThrottleBucket['levels'], quota: CapacitySnapshot['github'], now: number, recent: boolean, observedAt: number): ThrottleBucket {
  return { key: 'github/' + name, levels, visibilityOnly: false,
    fresh: recent && quota != null && quota.limit > 0 && Date.parse(quota.resets_at) > now,
    remaining: quota && quota.limit > 0 ? Math.max(0, Math.min(100, quota.remaining / quota.limit * 100)) : null,
    reset: quota?.resets_at ?? null, observedAt: new Date(observedAt).toISOString() };
}

function recent(observed: string | null, freshMs: number, now: number) {
  return observed !== null && Date.parse(observed) <= now && now - Date.parse(observed) <= freshMs;
}
