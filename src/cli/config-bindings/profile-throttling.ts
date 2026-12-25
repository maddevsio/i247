import type { FactoryConfig } from '../../config/config.js';
import type { CapacitySnapshot } from '../../capacity/schema.js';
import { providerBucket } from '../../throttle/observation.js';
import { evaluateThrottle } from '../../throttle/evaluate.js';
import { thresholdLine } from '../../capacity/snapshot-display.js';
import { adeQuotaBinding } from '../../capacity/profile-quota.js';
import { profileThrottleHistory } from '../../throttle/runtime.js';
import type { Binding } from './bindings.js';

export function profileThrottling(config: FactoryConfig, snapshot: CapacitySnapshot, row: CapacitySnapshot['products'][number] | undefined, profile: Binding) {
  if (!row) return 'unknown · matching quota unavailable';
  const binding = snapshot.source === 'ade' ? adeQuotaBinding(snapshot, row) : undefined;
  const history = binding ? profileThrottleHistory(config, binding) : [];
  if (profile.status !== 'confirmed' && !history.length) return unknownThrottle(row, profile);

  const policy = config.capacity.throttle?.providers[row.product];
  const now = Date.now();
  const buckets = policy?.windows.map(rule => {
    const bucket = providerBucket(row.product, policy, rule, row.quota, config.policy.capacityFreshMs, now);
    return { ...bucket, binding, fresh: bucket.fresh && profile.status === 'confirmed' };
  }) ?? [];
  const status = evaluateThrottle(buckets, history, now);
  if (status.reasons.length) return status.reasons.map(thresholdLine).join(' · ');
  if (row.quota.status !== 'available' || profile.status !== 'confirmed') return unknownThrottle(row, profile);
  return status.unknown.length ? 'unknown · applicable window unavailable' : 'no action needed';
}

function unknownThrottle(row: CapacitySnapshot['products'][number], profile: Binding) {
  if (row.quota.observed_at && row.quota.freshness === 'last_known') return 'unknown · quota snapshot is stale';
  if (row.quota.status !== 'available') return 'unknown · matching quota unavailable';
  return profile.status !== 'confirmed' ? 'unknown · account or model unverified' : 'unknown · applicable window unavailable';
}
