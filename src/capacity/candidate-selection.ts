import { evaluateThrottle } from '../throttle/evaluate.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
import type { FactoryConfig } from '../config/config.js';
import type { CapacitySnapshot } from './schema.js';
import { candidateBuckets } from './candidate-buckets.js';
import { resolveBinding } from '../config/state/bindings.js';
import { profileQuota } from './profile-quota.js';

/** Only fresh, complete quota observations establish eligibility; reset alone is not capacity. */
export function selectCandidate(config: FactoryConfig, role: string, snapshot: CapacitySnapshot | undefined, now: number, restrictions?: ThrottleReason[]) {

  const candidates = config.roles[role]?.candidates;
  if (!candidates) return undefined;
  const project = config;
  const policy = project.capacity.throttle;
  const buckets = policy && snapshot ? candidateBuckets(policy, snapshot, project.policy.capacityFreshMs, now) : [];
  const effective = restrictions ?? evaluateThrottle(buckets, [], now).reasons;
  const localOrca = nativeOrcaParent(config, role, snapshot);
  const reasons: string[] = [];
  for (const id of candidates) {
    const candidate = config.profiles[id];
    const { driver, windows, limits } = candidateEvidence(config, snapshot, candidate, buckets, effective, now, localOrca);
    const retained = latestReset(limits.filter(reason => reason.bucket.startsWith(driver + '/') && !reason.visibilityOnly
      && (reason.strategy === 'stop' || reason.strategy === 'narrow' && config.roles[role].permissions.includes('work.submit'))
      && (reason.reset === null || Date.parse(reason.reset) > now)));
    if (retained) {
      reasons.push(lowReason(retained));
    } else if (!windows.length || windows.some(bucket => !bucket.fresh || !bucket.complete)) {
      reasons.push(`${candidate.provider} quota unknown; not selected`);
    } else {
      return { candidate, reasons, notice: null };
    }
  }
  return { candidate: null, reasons, notice: 'No candidate has verified quota; assignment proceeds; assigned planning actor chooses launch explicitly' };
}

function nativeOrcaParent(config: FactoryConfig, role: string, snapshot: CapacitySnapshot | undefined) {
  const placement = config.topology.actors[role];
  if (snapshot?.ade !== 'orca' || !snapshot.caller_session || placement?.placement !== 'delegate' || !placement.parent) return false;
  const parent = resolveBinding(config, placement.parent).session;
  return parent?.backend === 'orca' && parent.surface === 'chat' && parent.sessionId === snapshot.caller_session;
}

function candidateEvidence(config: FactoryConfig, snapshot: CapacitySnapshot | undefined,
  candidate: { provider: string; model: string }, buckets: ReturnType<typeof candidateBuckets>,
  effective: ThrottleReason[], now: number, localOrca: boolean) {
  if (snapshot?.source !== 'ade') return {
    driver: candidate.provider,
    windows: buckets.filter(bucket => bucket.key.startsWith(candidate.provider + '/')),
    limits: effective,
  };
  const row = profileQuota(snapshot, candidate, localOrca);
  const policy = config.capacity.throttle;
  if (!row || !policy) return { driver: candidate.provider, windows: [], limits: [] };
  const windows = candidateBuckets(policy, { ...snapshot, products: [row] }, config.policy.capacityFreshMs, now)
    .filter(bucket => bucket.key.startsWith(row.product + '/'));
  return { driver: row.product, windows, limits: evaluateThrottle(windows, [], now).reasons };
}

function lowReason(reason: ThrottleReason) {
  return `${reason.bucket} below ${reason.below}% until ${reason.reset ?? 'unknown reset'}`;
}

function latestReset<T extends { reset: string | null }>(windows: T[]): T | undefined {
  return windows.sort((a, b) => (b.reset === null ? Infinity : Date.parse(b.reset)) - (a.reset === null ? Infinity : Date.parse(a.reset)))[0];
}
