import type { FactoryConfig } from '../config/config.js';
import type { ThrottleBucket } from './evaluate.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';

/** Profiles declare provider use; permissions identify implementation roles. */
export function scopeThrottleBuckets(config: FactoryConfig, buckets: ThrottleBucket[]): void {
  for (const bucket of buckets) {
    if (bucket.affectedRoles) continue;
    const provider = bucket.key.split('/')[0];
    const roles = Object.entries(config.roles).filter(([, role]) => provider === 'github' || config.profiles[role.profile].provider === provider);
    bucket.affectedRoles = roles.map(([id]) => id);
    bucket.narrowRoles = roles.filter(([, role]) => role.permissions.includes('work.submit')).map(([id]) => id);
  }
}

export function throttleRoleScope(config: FactoryConfig, role: string) {
  return { affectedRoles: [role], narrowRoles: config.roles[role].permissions.includes('work.submit') ? [role] : [] };
}

/** CI has no model-provider role today; only GitHub quotas affect its lanes. */
export function ciThrottleNarrow(status: ThrottleStatus | undefined): boolean {
  return status?.reasons.some(reason => reason.bucket.startsWith('github/') && !reason.visibilityOnly && reason.cap !== null) ?? false;
}
