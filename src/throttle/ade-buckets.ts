import type { CapacitySnapshot } from '../capacity/schema.js';
import { adeQuotaBinding, roleProfileQuota, verifiedThrottleRoute } from '../capacity/profile-quota.js';
import type { FactoryConfig } from '../config/config.js';
import type { ThrottleBucket } from './evaluate.js';
import { throttleRoleScope } from './roles.js';
import { providerBucket, throttleBuckets } from './observation.js';

export function configuredThrottleBuckets(config: FactoryConfig, snapshot: CapacitySnapshot, now: number, observedAt = now, diagnostic = false) {
  const policy = config.capacity.throttle!;
  const freshMs = config.policy.capacityFreshMs;
  const buckets = throttleBuckets(policy, snapshot, freshMs, now, observedAt);
  if (snapshot.source !== 'ade') return buckets;
  const scoped = new Map<string, ThrottleBucket>();
  for (const [roleId, role] of Object.entries(config.roles)) {
    const profile = config.profiles[role.profile];
    const row = roleProfileQuota(config, roleId, snapshot, profile, diagnostic);
    if (!row?.scope || !diagnostic && row.quota.status !== 'available') continue;
    const provider = policy.providers[row.product];
    if (!provider) continue;
    const binding = adeQuotaBinding(snapshot, row);
    const route = verifiedThrottleRoute(snapshot, row, roleId, profile.model);
    for (const rule of provider.windows) {
      const bucket = providerBucket(row.product, provider, rule, row.quota, freshMs, now);
      bucket.missingReading = row.quota.pools.length === 0;
      addRole(scoped, bucket, binding, throttleRoleScope(config, roleId), route);
    }
  }
  const matched = new Set([...scoped.values()].map(bucket => bucket.key));
  return [...buckets.filter(bucket => !matched.has(bucket.key)).map(unscopedAdeBucket), ...scoped.values()];
}

function addRole(scoped: Map<string, ThrottleBucket>, bucket: ThrottleBucket, binding: string, scope: ReturnType<typeof throttleRoleScope>, route: string | undefined) {
  const key = bucket.key + '/' + binding;
  const existing = scoped.get(key);
  if (existing) {
    existing.affectedRoles!.push(...scope.affectedRoles);
    existing.narrowRoles!.push(...scope.narrowRoles);
    if (route) (existing.displayRoutes ??= {})[scope.affectedRoles[0]] = route;
  } else {
    scoped.set(key, { ...bucket, binding, ...scope, ...(route && { displayRoutes: { [scope.affectedRoles[0]]: route } }) });
  }
}

function unscopedAdeBucket(bucket: ThrottleBucket): ThrottleBucket {
  return bucket.key.startsWith('github/') ? bucket
    : { ...bucket, binding: 'ade:unmatched', affectedRoles: [], narrowRoles: [] };
}
