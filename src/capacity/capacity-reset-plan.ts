import { createHash } from 'node:crypto';
import type { FactoryConfig } from '../config/config.js';
import type { ProductQuota } from './capacity-quota.js';
import { resetAccount, resetWindowCount, type ResetLedger } from './capacity-reset-store.js';
import { throttleBuckets } from '../throttle/throttle-observation.js';
import { thresholdRemedy } from '../throttle/throttle-remedy.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type Attempt = ResetLedger['attempts'][number];

export function prepareReset(config: FactoryConfig, project: string, provider: 'codex' | 'claude', identity: string, observed: ProductQuota['quota'], ledger: ResetLedger, retry: boolean): { attempt: Attempt; replay: boolean } {
  const quota = freshQuota(observed);
  const policy = config.projects[project].capacity.throttle!;
  const now = Date.now();
  const snapshot = { source: 'builtin' as const, status: 'available' as const, reason: null, observed_at: quota.observed_at,
    freshness: 'fresh' as const, cached: false, products: [{ product: provider, quota }] };
  const buckets = throttleBuckets(policy, snapshot, config.projects[project].policy.capacityFreshMs, now);
  const account = resetAccount(provider, identity);
  const pending = pendingReset(ledger, account, retry);
  if (pending) return { attempt: retryReset(pending, buckets, provider, retry), replay: true };
  for (const bucket of buckets.filter(item => item.key.startsWith(provider + '/'))) {
    if (!knownBucket(bucket, provider)) continue;
    const level = bucket.levels.find(item => bucket.remaining! < item.belowPercent);
    if (!level || thresholdRemedy(bucket.remedy, level.strategy).strategy !== 'reset') continue;
    const window = bucket.key + '/' + bucket.reset;
    const attempts = ledger.attempts.filter(item => item.account === account && item.window.startsWith(bucket.key + '/'));
    const rule = policy.providers[provider]!.windows.find(rule => provider + '/' + rule.windowMinutes === bucket.key)!;
    if (attempts.some(item => !item.recovered) || resetWindowCount(attempts, now) >= (rule.maxPerWindow ?? policy.providers[provider]!.maxPerWindow ?? 1)) continue;
    const key = window + '/' + attempts.length;
    const attempt: Attempt = { recovered: false, key, window, account, id: createHash('sha256').update(account + '/' + key).digest('hex'), state: 'pending', remaining: quota.resets!.available_count! };
    ledger.attempts.push(attempt);
    return { attempt, replay: false };
  }
  throw new VerbRefusal('No usable reset: fresh threshold, reserve, ordered remedies and window budget required; apply fallback');
}

function knownBucket(bucket: ReturnType<typeof throttleBuckets>[number], provider: string) {
  return bucket.key.startsWith(provider + '/') && bucket.fresh && bucket.complete !== false && bucket.remaining !== null && bucket.reset !== null;
}

function freshQuota(observed: ProductQuota['quota']) {
  return { ...observed, freshness: observed.freshness ?? 'live', age_seconds: observed.age_seconds ?? 0 };
}

function retryReset(pending: Attempt, buckets: ReturnType<typeof throttleBuckets>, provider: string, retry: boolean): Attempt {
  const bucket = buckets.find(bucket => pending.window.startsWith(bucket.key + '/') && knownBucket(bucket, provider));
  if (!bucket) throw new VerbRefusal('Fresh known quota required before retry');
  if (provider !== 'claude') {
    if (bucket.remedy?.resets == null) throw new VerbRefusal('Fresh known quota required before retry');
    if (bucket.remedy.resets <= bucket.remedy.keep) throw new VerbRefusal('Reset reserve forbids retry; apply fallback');
  }
  if (!retry) throw new VerbRefusal('Reset outcome pending; retry explicitly with --retry and the persisted key');
  return pending;
}

function pendingReset(ledger: ResetLedger, account: string, retry: boolean) {
  const pending = ledger.attempts.filter(item => item.state === 'pending');
  const own = pending.find(item => item.account === account);
  if (retry && !own && pending.length) throw new VerbRefusal('Pending reset belongs to another account; never reselect on retry');
  return own;
}
