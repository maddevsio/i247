import { createHash } from 'node:crypto';
import type { CapacitySnapshot } from '../capacity/schema.js';
import { roleProfileQuota } from '../capacity/profile-quota.js';
import type { FactoryConfig } from '../config/config.js';
import type { ThrottleBucket } from './evaluate.js';
import { providerBucket, throttleBuckets } from './observation.js';

export function configuredThrottleBuckets(config: FactoryConfig, snapshot: CapacitySnapshot, now: number, observedAt = now) {
  const policy = config.capacity.throttle!;
  const freshMs = config.policy.capacityFreshMs;
  const buckets = throttleBuckets(policy, snapshot, freshMs, now, observedAt);
  if (snapshot.source !== 'ade') return buckets;
  const scoped = new Map<string, ThrottleBucket>();
  for (const [roleId, role] of Object.entries(config.roles)) {
    const row = roleProfileQuota(config, roleId, snapshot, config.profiles[role.profile]);
    if (!row?.scope || row.quota.status !== 'available') continue;
    const provider = policy.providers[row.product];
    if (!provider) continue;
    const applicability = row.quota.pools.flatMap(pool => pool.windows.map(({ label, group, model_ids }) => [label, group, model_ids]));
    const binding = 'ade:' + createHash('sha256').update(JSON.stringify([snapshot.ade, row.scope, applicability])).digest('hex');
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
