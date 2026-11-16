import { evaluateThrottle } from '../throttle/throttle-evaluate.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
import type { FactoryConfig } from '../config/config.js';
import type { CapacitySnapshot } from './capacity-schema.js';
import { candidateBuckets } from './candidate-buckets.js';

type Candidate = NonNullable<FactoryConfig['roles'][string]['candidates']>[number];

/** Only fresh, complete quota observations establish eligibility; reset alone is not capacity. */
export function selectCandidate(config: FactoryConfig, projectId: string, role: string, snapshot: CapacitySnapshot | undefined, now: number, restrictions?: ThrottleReason[]) {
  const candidates = config.roles[role]?.candidates;
  if (!candidates) return undefined;
  const project = config.projects[projectId];
  const policy = project.capacity.throttle;
  const buckets = policy && snapshot ? candidateBuckets(policy, snapshot, project.policy.capacityFreshMs, now) : [];
  const effective = restrictions ?? evaluateThrottle(buckets, [], now).reasons;
  const reasons: string[] = [];
  for (const candidate of candidates) {
    const windows = buckets.filter(bucket => bucket.key.startsWith(candidate.provider + '/'));
    const retained = latestReset(effective.filter(reason => reason.bucket.startsWith(candidate.provider + '/') && !reason.visibilityOnly
      && (reason.strategy === 'stop' || reason.strategy === 'narrow' && config.roles[role].permissions.includes('work.submit'))
      && (reason.reset === null || Date.parse(reason.reset) > now)));
    if (retained) {
      reasons.push(lowReason(retained));
    } else if (!windows.length || windows.some(bucket => !bucket.fresh || !bucket.complete)) {
      reasons.push(`${candidate.provider} quota unknown; not selected`);
    } else {
      return selection(candidate, reasons);
    }
  }
  return { candidate: null, reasons, notice: 'No candidate has verified quota; assignment proceeds; coordinator chooses launch explicitly' };
}

function selection(candidate: Candidate, reasons: string[]) {
  return { candidate, reasons, notice: null };
}

function lowReason(reason: ThrottleReason) {
  return `${reason.bucket} below ${reason.below}% until ${reason.reset ?? 'unknown reset'}`;
}

function latestReset<T extends { reset: string | null }>(windows: T[]): T | undefined {
  return windows.sort((a, b) => (b.reset === null ? Infinity : Date.parse(b.reset)) - (a.reset === null ? Infinity : Date.parse(a.reset)))[0];
}
