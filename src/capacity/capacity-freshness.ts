import { millisecondsPerSecond } from '../model/time-units.js';
import type { CapacitySnapshot } from './capacity-schema.js';

function age(observed: string | null, now: number): number | null {
  return observed === null ? null : now - Date.parse(observed);
}

export function current(snapshot: CapacitySnapshot, now: number, freshMilliseconds: number): CapacitySnapshot {
  const snapshotAge = age(snapshot.observed_at, now);
  if (snapshotAge !== null && (snapshotAge < 0 || snapshotAge > freshMilliseconds)) {
    snapshot.status = 'unknown'; snapshot.reason = 'stale'; snapshot.freshness = 'stale';
  }
  for (const { quota } of snapshot.products) currentQuota(quota, snapshot.freshness, now, freshMilliseconds);
  return snapshot;
}

function currentQuota(quota: CapacitySnapshot['products'][number]['quota'], freshness: CapacitySnapshot['freshness'], now: number, freshMilliseconds: number) {
  const providerAge = age(quota.observed_at, now);
  quota.age_seconds = providerAge === null ? null : Math.floor(providerAge / millisecondsPerSecond);
  if (quota.status === 'unavailable' && (freshness === 'stale' || providerAge !== null && (providerAge < 0 || providerAge > freshMilliseconds))) quota.freshness = 'last_known';
  if (quota.status !== 'unavailable' && (freshness === 'stale' || providerAge === null || providerAge < 0
    || providerAge > freshMilliseconds || quota.freshness === 'last_known')) {
    quota.status = 'unknown';
    quota.freshness = 'last_known';
  }
  expireQuotaWindows(quota, now);
}

function expireQuotaWindows(quota: CapacitySnapshot['products'][number]['quota'], now: number) {
  for (const pool of quota.pools) {
    for (const window of pool.windows) {
      if (window.resets_at !== null && Date.parse(window.resets_at) <= now) {
        window.state = 'expired_window'; window.remaining_percent = null; window.used_percent = null;
      }
    }
  }
}
