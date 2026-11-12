import type { ThrottleLevel, ThrottleReason, ThrottleStatus } from './throttle-schema.js';
import { throttleResetHorizon } from './throttle-windows.js';

export type ThrottleBucket = {
  key: string; remaining: number | null; reset: string | null; observedAt: string | null;
  fresh: boolean; visibilityOnly: boolean; levels: ThrottleLevel[];
  binding?: string;
  complete?: boolean;
};

/** Stateful hysteresis is pure: callers persist the result before admission effects. */
export function evaluateThrottle(buckets: ThrottleBucket[], previous: ThrottleReason[], now: number): ThrottleStatus {
  const reasons: ThrottleReason[] = [];
  const unknown: string[] = [];
  for (const bucket of buckets) {
    if (!bucket.fresh || bucket.remaining === null || bucket.complete === false) unknown.push(bucket.key);
    for (const level of bucket.levels) {
      const key = bucket.key + '/' + level.id;
      const prior = previous.find(reason => reason.key === key && (bucket.binding === undefined || reason.binding === bucket.binding) && (reason.reset === null || Date.parse(reason.reset) > now));
      const reason = evaluateLevel(bucket, level, key, prior, now);
      if (reason) reasons.push(reason);
    }
  }
  const effective = reasons.filter(reason => !reason.visibilityOnly);
  const caps = effective.filter(reason => reason.cap !== null).map(reason => reason.cap!);
  return { mode: effective.some(reason => reason.strategy === 'stop') ? 'stop' : caps.length ? 'narrow' : 'normal',
    maxImplementers: caps.length ? Math.min(...caps) : null, reasons, unknown };
}

function evaluateLevel(bucket: ThrottleBucket, level: ThrottleLevel, key: string, prior: ThrottleReason | undefined, now: number): ThrottleReason | null {
  const expired = bucket.reset !== null && Date.parse(bucket.reset) <= now;
  const fresh = bucket.fresh && bucket.remaining !== null && !expired && chronological(bucket, prior);
  if (!fresh || prior && bucket.complete === false) return retainReason(bucket, prior, fresh);
  const threshold = prior ? level.recoverPercent : level.belowPercent;
  if (bucket.remaining! >= threshold) return null;
  return { key, bucket: bucket.key, rule: level.id, strategy: level.strategy,
    cap: level.maxImplementers ?? null, remaining: bucket.remaining, below: level.belowPercent,
    reset: prior ? throttleResetHorizon(prior.reset, bucket.reset) : bucket.reset, observedAt: bucket.observedAt, freshness: 'fresh', visibilityOnly: bucket.visibilityOnly, binding: bucket.binding ?? prior?.binding ?? null };
}

function chronological(bucket: ThrottleBucket, prior: ThrottleReason | undefined) {
  return prior?.observedAt == null || bucket.observedAt === null || Date.parse(bucket.observedAt) >= Date.parse(prior.observedAt);
}

function retainReason(bucket: ThrottleBucket, prior: ThrottleReason | undefined, fresh: boolean): ThrottleReason | null {
  if (!prior) return null;
  return { ...prior, reset: fresh ? throttleResetHorizon(prior.reset, bucket.reset) : prior.reset,
    visibilityOnly: bucket.visibilityOnly, freshness: 'last_known' };
}
