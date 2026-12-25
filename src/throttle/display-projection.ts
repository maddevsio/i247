import type { ThrottleReason } from '../config/throttle-schema.js';
import { evaluateThrottle, type ThrottleBucket } from './evaluate.js';

function projectPrior(bucket: ThrottleBucket, prior: ThrottleReason): ThrottleReason | undefined {
  if (!bucket.binding || bucket.key !== prior.bucket) return;
  const sameWindow = prior.binding === bucket.binding;
  if (!sameWindow && !bucket.missingReading) return;
  const eligible = prior.strategy === 'narrow' ? bucket.narrowRoles : bucket.affectedRoles;
  const affectedRoles = prior.affectedRoles?.filter(role => {
    const route = bucket.displayRoutes?.[role];
    return eligible?.includes(role) && route !== undefined && (prior.displayRoutes ? route === prior.displayRoutes[role] : sameWindow);
  });
  if (!affectedRoles?.length) return;
  return { ...prior, affectedRoles, binding: bucket.binding };
}

/** Project persisted actions through the current account, window and role scope. */
export function observeThrottleDisplay(buckets: ThrottleBucket[], history: ThrottleReason[], now: number) {
  return buckets.flatMap(bucket => {
    const prior = history.flatMap(reason => projectPrior(bucket, reason) ?? []);
    return evaluateThrottle([bucket], prior, now).reasons.map(reason => ({
      ...reason, recovery: bucket.levels.find(level => level.id === reason.rule)!.recoverPercent,
    }));
  });
}
