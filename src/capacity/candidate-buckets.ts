import type { ThrottleConfig } from '../throttle/throttle-schema.js';
import type { ThrottleBucket } from '../throttle/throttle-evaluate.js';
import { aggregateThrottleWindows } from '../throttle/throttle-windows.js';
import type { CapacitySnapshot } from './capacity-schema.js';

type Quota = CapacitySnapshot['products'][number]['quota'];
type Provider = NonNullable<ThrottleConfig['providers']['codex']>;

/** Unconfigured observed windows inherit the provider's highest entry threshold. */
export function candidateBuckets(policy: ThrottleConfig, snapshot: CapacitySnapshot, freshMs: number, now: number): ThrottleBucket[] {
  return Object.entries(policy.providers).flatMap(([name, provider]) => {
    const quota = snapshot.products.find(product => product.product === name)?.quota;
    const windows = quota?.pools.flatMap(pool => pool.windows) ?? [];
    const durations = new Set([...provider.windows.map(rule => rule.windowMinutes), ...windows.map(window => window.window_minutes)]);
    return [...durations].map(duration => candidateBucket(name, provider, duration, quota, freshMs, now));
  });
}

function candidateBucket(name: string, provider: Provider, duration: number | null, quota: Quota | undefined, freshMs: number, now: number): ThrottleBucket {
  const fallback = provider.windows.reduce((highest, rule) => rule.thresholds[0].belowPercent > highest.thresholds[0].belowPercent ? rule : highest);
  const levels = (provider.windows.find(rule => rule.windowMinutes === duration) ?? fallback).thresholds;
  const windows = quota?.pools.flatMap(pool => pool.windows).filter(window => window.window_minutes === duration) ?? [];
  const aggregate = aggregateThrottleWindows(windows, now);
  const exhausted = windows.filter(window => window.remaining_percent !== null && window.remaining_percent < levels[0].belowPercent && (window.resets_at === null || Date.parse(window.resets_at) > now));
  const binding = exhausted.length ? aggregateThrottleWindows(exhausted, now) : aggregate;
  const observedAt = quota?.observed_at ?? null;
  const fresh = quota?.status === 'available' && quota.freshness !== 'last_known' && observedAt !== null && Date.parse(observedAt) <= now && now - Date.parse(observedAt) <= freshMs;
  return { key: `${name}/${duration ?? 'monthly'}`, levels, ...aggregate, reset: binding.reset,
    complete: aggregate.complete && windows.every(window => window.resets_at === null || Date.parse(window.resets_at) > now),
    fresh: fresh && aggregate.remaining !== null, observedAt, visibilityOnly: false };
}
