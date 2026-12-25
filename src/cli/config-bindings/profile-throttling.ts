import type { FactoryConfig } from '../../config/config.js';
import type { CapacitySnapshot } from '../../capacity/schema.js';
import { providerBucket } from '../../throttle/observation.js';
import { observeThrottleDisplay } from '../../throttle/display-projection.js';
import { thresholdLine } from '../../capacity/snapshot-display.js';
import { adeQuotaBinding, verifiedThrottleRoute } from '../../capacity/profile-quota.js';
import { readDisplayThrottleHistory } from '../../throttle/runtime.js';
import { throttleRoleScope } from '../../throttle/roles.js';
import type { Binding } from './bindings.js';

export function profileThrottling(config: FactoryConfig, role: string, snapshot: CapacitySnapshot, row: CapacitySnapshot['products'][number] | undefined, profile: Binding) {
  if (!row) return 'unknown · matching quota unavailable';
  const binding = snapshot.source === 'ade' ? adeQuotaBinding(snapshot, row) : undefined;
  if (profile.status !== 'confirmed') return unknownThrottle(row);
  const route = verifiedThrottleRoute(snapshot, row, role, profile.model!);

  const policy = config.capacity.throttle?.providers[row.product];
  const now = Date.now();
  const scope = throttleRoleScope(config, role);
  const buckets = policy?.windows.map(rule => {
    const bucket = providerBucket(row.product, policy, rule, row.quota, config.policy.capacityFreshMs, now);
    return { ...bucket, ...scope, binding, ...(route && { displayRoutes: { [role]: route } }), missingReading: row.quota.pools.length === 0 };
  }) ?? [];
  const reasons = observeThrottleDisplay(buckets, readDisplayThrottleHistory(config), now);
  if (reasons.length) return reasons.map(thresholdLine).join(' · ');
  if (row.quota.status !== 'available') return unknownThrottle(row);
  return buckets.some(bucket => !bucket.fresh || bucket.complete === false) ? 'unknown · applicable window unavailable' : 'no action needed';
}

function unknownThrottle(row: CapacitySnapshot['products'][number]) {
  if (row.quota.observed_at && row.quota.freshness === 'last_known') return 'unknown · quota snapshot is stale';
  if (row.quota.status !== 'available') return 'unknown · matching quota unavailable';
  return 'unknown · account or model unverified';
}
