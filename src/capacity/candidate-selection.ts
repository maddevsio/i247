import type { ThrottleBucket } from '../throttle/throttle-evaluate.js';
import type { ThrottleReason } from '../throttle/throttle-schema.js';
import type { FactoryConfig } from '../config/config.js';
import type { CapacitySnapshot } from './capacity-schema.js';
import { candidateBuckets } from './candidate-buckets.js';

type Candidate = NonNullable<FactoryConfig['roles'][string]['candidates']>[number];

/** Only fresh, complete quota observations establish eligibility; reset alone is not capacity. */
export function selectCandidate(config: FactoryConfig, projectId: string, role: string, snapshot: CapacitySnapshot | undefined, now: number, restrictions: ThrottleReason[] = []) {
  const candidates = config.roles[role]?.candidates;
  if (!candidates) return undefined;
  const project = config.projects[projectId];
  const policy = project.capacity.throttle;
  const buckets = policy && snapshot ? candidateBuckets(policy, snapshot, project.policy.capacityFreshMs, now) : [];
  const reasons: string[] = [];
  for (const candidate of candidates) {
    const windows = buckets.filter(bucket => bucket.key.startsWith(candidate.provider + '/'));
    const retained = latestReset(restrictions.filter(reason => reason.bucket.startsWith(candidate.provider + '/') && (reason.reset === null || Date.parse(reason.reset) > now)));
    const low = latestReset(windows.filter(bucket => bucket.fresh && bucket.remaining! < bucket.levels[0].belowPercent));
    if (retained || low) {
      reasons.push(lowReason(retained, low));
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

function lowReason(retained: ThrottleReason | undefined, low: ThrottleBucket | undefined) {
  const bucket = retained?.bucket ?? low!.key;
  const below = retained?.below ?? low!.levels[0].belowPercent;
  const reset = retained ? retained.reset : low!.reset;
  return `${bucket} below ${below}% until ${reset ?? 'unknown reset'}`;
}

function latestReset<T extends { reset: string | null }>(windows: T[]): T | undefined {
  return windows.sort((a, b) => (b.reset === null ? Infinity : Date.parse(b.reset)) - (a.reset === null ? Infinity : Date.parse(a.reset)))[0];
}
