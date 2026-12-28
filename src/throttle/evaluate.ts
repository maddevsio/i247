import type { ThrottleLevel, ThrottleReason, ThrottleStatus } from '../config/throttle-schema.js';
import { thresholdRemedy, type RemedyContext } from './remedy.js';
import { throttleResetHorizon } from './windows.js';

export type ThrottleBucket = {
  key: string; remaining: number | null; reset: string | null; observedAt: string | null;
  fresh: boolean; visibilityOnly: boolean; levels: ThrottleLevel[];
  binding?: string;
  affectedRoles?: string[];
  narrowRoles?: string[];
  displayRoutes?: Record<string, string>;
  missingReading?: boolean;
  complete?: boolean;
  remedy?: RemedyContext;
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
  const limitedMode = caps.length ? 'narrow' : 'normal';
  return { mode: effective.some(reason => reason.strategy === 'stop') ? 'stop' : limitedMode,
    maxImplementers: caps.length ? Math.min(...caps) : null, reasons, unknown };
}

function evaluateLevel(bucket: ThrottleBucket, level: ThrottleLevel, key: string, prior: ThrottleReason | undefined, now: number): ThrottleReason | null {
  const expired = bucket.reset !== null && Date.parse(bucket.reset) <= now;
  const fresh = bucket.fresh && bucket.remaining !== null && !expired && chronological(bucket, prior);
  if (!fresh || prior && bucket.complete === false) return retainReason(bucket, prior, fresh);
  const threshold = prior ? level.recoverPercent : level.belowPercent;
  if (bucket.remaining! >= threshold) return null;
  const remedy = reasonRemedy(bucket, level);
  return { key, bucket: bucket.key, rule: level.id, ...remedy,
    ...(bucket.displayRoutes && { displayRoutes: bucket.displayRoutes }), cap: remedy.cap, remaining: bucket.remaining, below: level.belowPercent,
    reset: prior ? throttleResetHorizon(prior.reset, bucket.reset) : bucket.reset, observedAt: bucket.observedAt, freshness: 'fresh', visibilityOnly: remedy.visibilityOnly, binding: bucket.binding ?? prior?.binding ?? null };
}

function chronological(bucket: ThrottleBucket, prior: ThrottleReason | undefined) {
  return prior?.observedAt == null || bucket.observedAt === null || Date.parse(bucket.observedAt) >= Date.parse(prior.observedAt);
}

function retainReason(bucket: ThrottleBucket, prior: ThrottleReason | undefined, fresh: boolean): ThrottleReason | null {
  // Older revisions could persist an ADE reset plan under a route hash.
  if (!prior || prior.strategy === 'reset' && prior.binding?.startsWith('ade:')) return null;
  const credits = prior.selectedRemedy === 'credits';
  return { ...prior, ...(credits ? { strategy: 'notify', cap: null } as const : {}), reset: fresh ? throttleResetHorizon(prior.reset, bucket.reset) : prior.reset,
    visibilityOnly: bucket.visibilityOnly || prior.visibilityOnly || credits, freshness: 'last_known' };
}

function reasonRemedy(bucket: ThrottleBucket, level: ThrottleLevel) {
  const remedy = thresholdRemedy(bucket.remedy, level.strategy);
  const strategy = remedy.credits ? 'notify' : remedy.strategy;
  const cap = strategy === 'narrow' && bucket.narrowRoles?.length !== 0 ? level.maxImplementers ?? 1 : null;
  const roles = strategy === 'narrow' ? bucket.narrowRoles : bucket.affectedRoles;
  return { ...(roles ? { affectedRoles: roles } : {}), strategy, cap, visibilityOnly: bucket.visibilityOnly || remedy.credits,
    ...(bucket.remedy ? { bankedResets: bucket.remedy.resets, selectedRemedy: remedy.selected, skippedRemedies: remedy.skipped } : {}) };
}
