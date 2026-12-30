import { evaluateThrottle } from '../throttle/evaluate.js';
import type { ThrottleReason } from '../config/throttle-schema.js';
import type { FactoryConfig } from '../config/config.js';
import type { CapacitySnapshot } from './schema.js';
import { candidateBuckets } from './candidate-buckets.js';
import { adeQuotaBinding, roleProfileQuota } from './profile-quota.js';
import { t3CapacityInventory } from './ade-snapshot.js';
import { t3Profile } from '../ade/t3/profile-settings.js';

type Profile = FactoryConfig['profiles'][string];

/** Only fresh, complete quota observations establish eligibility; reset alone is not capacity. */
export function selectCandidate(config: FactoryConfig, role: string, snapshot: CapacitySnapshot | undefined, now: number, restrictions?: ThrottleReason[]) {

  const candidates = config.roles[role]?.candidates;
  if (!candidates) return undefined;
  const project = config;
  const policy = project.capacity.throttle;
  const buckets = policy && snapshot ? candidateBuckets(policy, snapshot, project.policy.capacityFreshMs, now) : [];
  const effective = restrictions ?? evaluateThrottle(buckets, [], now).reasons;
  const reasons: string[] = [];
  for (const id of candidates) {
    const candidate = config.profiles[id];
    const { driver, windows, limits } = candidateEvidence(config, role, snapshot, candidate, buckets, effective, now, restrictions !== undefined);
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

function candidateEvidence(config: FactoryConfig, role: string, snapshot: CapacitySnapshot | undefined,
  candidate: Profile, buckets: ReturnType<typeof candidateBuckets>,
  effective: ThrottleReason[], now: number, persisted: boolean) {
  if (snapshot?.source !== 'ade') return {
    driver: candidate.provider,
    windows: buckets.filter(bucket => bucket.key.startsWith(candidate.provider + '/')),
    limits: effective,
  };
  const scoped = scopedCandidate(config, role, snapshot, candidate, now);
  if (!scoped) return { driver: candidate.provider, windows: [], limits: [] };
  const { driver, windows, binding } = scoped;
  const limits = persisted ? effective.filter(reason => reason.binding === binding) : evaluateThrottle(windows, [], now).reasons;
  return { driver, windows, limits };
}

function scopedCandidate(config: FactoryConfig, role: string, snapshot: CapacitySnapshot,
  candidate: Profile, now: number) {
  const inventory = snapshot.ade === 't3' ? t3CapacityInventory(snapshot) : undefined;
  const resolved = inventory && t3Profile(config, role, candidate, inventory);
  if (resolved?.problems.length) return;
  const row = roleProfileQuota(config, role, snapshot, candidate, false, resolved?.selection?.instanceId);
  const policy = config.capacity.throttle;
  if (!row || !policy) return;
  const binding = adeQuotaBinding(snapshot, row);
  const windows = candidateBuckets(policy, { ...snapshot, products: [row] }, config.policy.capacityFreshMs, now)
    .filter(bucket => bucket.key.startsWith(row.product + '/'))
    .map(bucket => ({ ...bucket, binding }));
  return { driver: row.product, windows, binding };
}

export function candidatePolicyBuckets(config: FactoryConfig, role: string, candidates: string[], snapshot: CapacitySnapshot, now: number) {
  if (snapshot.source !== 'ade') return candidateBuckets(config.capacity.throttle!, snapshot, config.policy.capacityFreshMs, now);
  const buckets = new Map<string, ReturnType<typeof candidateBuckets>[number]>();
  for (const profile of candidates) {
    const scoped = scopedCandidate(config, role, snapshot, config.profiles[profile], now);
    for (const bucket of scoped?.windows ?? []) buckets.set(bucket.key + '/' + scoped!.binding, bucket);
  }
  return [...buckets.values()];
}

function lowReason(reason: ThrottleReason) {
  return `${reason.bucket} below ${reason.below}% until ${reason.reset ?? 'unknown reset'}`;
}

function latestReset<T extends { reset: string | null }>(windows: T[]): T | undefined {
  return windows.sort((a, b) => (b.reset === null ? Infinity : Date.parse(b.reset)) - (a.reset === null ? Infinity : Date.parse(a.reset)))[0];
}
