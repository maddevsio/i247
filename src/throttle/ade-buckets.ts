import type { CapacitySnapshot } from '../capacity/schema.js';
import { adeQuotaBinding, roleProfileQuota } from '../capacity/profile-quota.js';
import type { FactoryConfig } from '../config/config.js';
import type { ThrottleBucket } from './evaluate.js';
import { providerBucket, throttleBuckets } from './observation.js';

export function configuredThrottleBuckets(config: FactoryConfig, snapshot: CapacitySnapshot, now: number, observedAt = now, diagnostic = false) {
  const policy = config.capacity.throttle!;
  const freshMs = config.policy.capacityFreshMs;
  const buckets = throttleBuckets(policy, snapshot, freshMs, now, observedAt);
  if (snapshot.source !== 'ade') return buckets;
  const scoped = new Map<string, ThrottleBucket>();
  for (const [roleId, role] of Object.entries(config.roles)) {
    const row = roleProfileQuota(config, roleId, snapshot, config.profiles[role.profile], diagnostic);
    if (!row?.scope || row.quota.status !== 'available') continue;
    const provider = policy.providers[row.product];
    if (!provider) continue;
    const binding = adeQuotaBinding(snapshot, row);
    for (const rule of provider.windows) {
      const bucket = providerBucket(row.product, provider, rule, row.quota, freshMs, now);
      addRole(scoped, bucket, binding, roleId, role.permissions.includes('work.submit'));
    }
  }
  const matched = new Set([...scoped.values()].map(bucket => bucket.key));
  return [...buckets.filter(bucket => !matched.has(bucket.key)).map(unscopedAdeBucket), ...scoped.values()];
}

function addRole(scoped: Map<string, ThrottleBucket>, bucket: ThrottleBucket, binding: string, role: string, implementsWork: boolean) {
  const key = bucket.key + '/' + binding;
  const existing = scoped.get(key);
  if (existing) {
    existing.affectedRoles!.push(role);
    if (implementsWork) existing.narrowRoles!.push(role);
  } else {
    scoped.set(key, { ...bucket, binding, affectedRoles: [role], narrowRoles: implementsWork ? [role] : [] });
  }
}

function unscopedAdeBucket(bucket: ThrottleBucket): ThrottleBucket {
  return bucket.key.startsWith('github/') ? bucket
    : { ...bucket, binding: 'ade:unmatched', affectedRoles: [], narrowRoles: [] };
}
