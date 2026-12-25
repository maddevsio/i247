import { percentScale } from '../model/percent.js';
import { limitResetPlans } from '../capacity/reset-store.js';
import { commandPhase, commandWaiting } from '../platform/command-progress.js';
import { repositoryStorageKey } from '../github/repository-alias.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { observeThrottleDisplay } from './display-projection.js';
import { adeQuotaBinding, roleProfileQuota } from '../capacity/profile-quota.js';
import { capacitySnapshot } from '../capacity/capacity.js';
import type { CapacitySnapshot } from '../capacity/schema.js';
import type { FactoryConfig } from '../config/config.js';
import { evaluateThrottle, type ThrottleBucket } from './evaluate.js';
import { configuredThrottleBuckets } from './ade-buckets.js';
import { throttleLines } from './output.js';
import type { ThrottleLevel, ThrottleReason, ThrottleStatus } from '../config/throttle-schema.js';
import { readThrottleState, saveThrottleState, throttleStorePath, withThrottleStore } from './store.js';
import { throttleSource } from './source.js';

import { scopeThrottleBuckets, ciThrottleNarrow } from './roles.js';

import { candidatePolicyBuckets, selectCandidate } from '../capacity/candidate-selection.js';

type Prepared = { snapshot: CapacitySnapshot; observedAt: number; identity: string };
const observations = new AsyncLocalStorage<Map<string, Prepared>>();

export function throttleKey(config: FactoryConfig, projectId: string): string {
  return projectId + '/' + repositoryStorageKey(config.githubReadiness?.repository ?? 'undefined');
}

function digest(config: FactoryConfig, projectId: string) {
  return createHash('sha256').update(JSON.stringify([throttleKey(config, projectId), config.capacity.throttle, config.capacitySource, config.roles, config.profiles])).digest('hex');
}

/** One async observation prepares synchronous domain gates; no routing or background loop. */
export function withThrottle<T>(config: FactoryConfig, projectId: string | undefined, operation: () => T | Promise<T>): T | Promise<T> {
  if (projectId !== undefined && projectId !== config.id || !config.capacity.throttle) return operation();
  return prepare(config).then(prepared => {
    commandPhase('observe');
    return observations.run(new Map([[prepared.identity, prepared]]), operation);
  });
}

async function prepare(config: FactoryConfig): Promise<Prepared> {
  commandPhase('throttle preparation');
  commandWaiting({ what: `capacity observation for ${config.id}` });
  let snapshot: CapacitySnapshot;
  try { snapshot = await capacitySnapshot(config); }
  finally { commandWaiting(null); }
  const entry = { snapshot, observedAt: Date.now(), identity: digest(config, config.id) };
  evaluatePrepared(config, config.id, entry);
  return entry;
}

export function currentThrottle(config: FactoryConfig, projectId: string): ThrottleStatus | undefined {
  if (!config.capacity.throttle) return undefined;
  const prepared = observations.getStore()?.get(digest(config, projectId));
  if (!prepared) {
    process.stderr.write('notice: throttle observation unavailable; proceed with capacity unknown\n');
    return undefined;
  }
  return evaluatePrepared(config, projectId, prepared);
}

function evaluatePrepared(config: FactoryConfig, projectId: string, prepared: Prepared): ThrottleStatus {
  const project = config;
  return withThrottleStore(throttleKey(config, projectId), path => {
    const previous = readThrottleState(path, prepared.identity);
    const buckets = configuredThrottleBuckets(project, prepared.snapshot, Date.now(), prepared.observedAt);
    const resetOperations = prepareRemedies(config, prepared.snapshot, buckets);
    const status = evaluateThrottle(buckets, previous, Date.now());
    if (resetOperations.length) status.resetOperations = resetOperations;
    saveThrottleState(path, prepared.identity, status.reasons);
    return status;
  });
}

/** Apply the existing identity, role and recorded reset-budget facts before remedy evaluation. */
function prepareRemedies(config: FactoryConfig, snapshot: CapacitySnapshot, buckets: ThrottleBucket[]) {

  scopeThrottleBuckets(config, buckets);
  const bindings = throttleSource(config.capacity.throttle!, snapshot);
  for (const bucket of buckets) bucket.binding ??= bindings.find(binding => binding.startsWith(bucket.key.split('/')[0] + ':') && !binding.endsWith(':unbound'));
  return limitResetPlans(buckets);
}

type ProjectedThrottle = ThrottleStatus & {
  buckets: string[];
  unresolved: Record<string, Pick<ThrottleLevel, 'belowPercent' | 'strategy'>[]>;
};

/** Project policy from one observed snapshot for scheduled display; no probe, state write or admission effect. */
export function projectedThrottle(config: FactoryConfig, snapshot: CapacitySnapshot): ProjectedThrottle | undefined {
  const policy = config.capacity.throttle;
  if (!policy) return undefined;
  const now = Date.now();
  const buckets = configuredThrottleBuckets(config, snapshot, now);
  const status = evaluateThrottle(buckets, [], now);
  const confirmed = new Set(status.reasons.map(reason => reason.key));
  const unresolved = Object.fromEntries(buckets.filter(bucket => status.unknown.includes(bucket.key)).map(bucket =>
    [bucket.key, bucket.levels.filter(level => !confirmed.has(bucket.key + '/' + level.id))
      .map(({ belowPercent, strategy }) => ({ belowPercent, strategy }))]));
  return { ...status, buckets: buckets.map(bucket => bucket.key), unresolved };
}

export function accountThresholds(config: FactoryConfig, snapshot: CapacitySnapshot) {
  if (!config.capacity.throttle) return [];
  const scopes: ReadonlyMap<string | null, string | null> = snapshot.source === 'ade' ? accountScopes(config, snapshot) : new Map<string | null, string | null>();
  const now = Date.now();
  const buckets = configuredThrottleBuckets(config, snapshot, now, now, true);
  return observeThrottleDisplay(buckets, readDisplayThrottleHistory(config), now).filter(reason => !reason.bucket.startsWith('github/'))
    .map(reason => ({ ...reason, account: scopes.get(reason.binding) ?? null }));
}

function accountScopes(config: FactoryConfig, snapshot: CapacitySnapshot) {
  return new Map(Object.entries(config.roles).flatMap(([role, definition]) => {
    const row = roleProfileQuota(config, role, snapshot, config.profiles[definition.profile], true);
    return row?.scope ? [[adeQuotaBinding(snapshot, row), row.scope.account] as const] : [];
  }));
}

/** Advisory reads use the same persisted hysteresis without updating admission state. */
export function readDisplayThrottleHistory(config: FactoryConfig) {
  try {
    return readThrottleState(throttleStorePath(throttleKey(config, config.id)), digest(config, config.id));
  } catch {
    return [];
  }
}

export function requireThrottle(config: FactoryConfig, projectId: string): ThrottleStatus | undefined {
  const status = currentThrottle(config, projectId);
  if (status?.mode === 'stop') process.stderr.write(`notice: ${throttleLines(status).join('; ')}; proceeding\n`);
  return status;
}

export function throttleQueueLimit(config: FactoryConfig, projectId: string, limit: number): number {
  return ciThrottleNarrow(requireThrottle(config, projectId)) ? Math.min(limit, 1) : limit;
}

export async function throttleCapacity(config: FactoryConfig, projectId?: string): Promise<Awaited<ReturnType<typeof capacitySnapshot>> & { throttling?: Record<string, ThrottleStatus | undefined> }> {
  if (!config.capacity.throttle) return capacitySnapshot(config, projectId);
  const identity = projectId ?? config.id;
  const prepared = observations.getStore()?.get(digest(config, identity));
  if (!prepared) {
    const snapshot = await capacitySnapshot(config, projectId);
    return projectId === undefined ? { ...snapshot, throttling: { [config.id]: currentThrottle(config, config.id) } } : snapshot;
  }
  return { ...prepared.snapshot, throttling: { [config.id]: currentThrottle(config, identity) } };
}

/** Assignment hints share the invocation observation without another quota request. */
export function candidateLaunch(config: FactoryConfig, projectId: string, role: string) {
  const snapshot = observations.getStore()?.get(digest(config, projectId))?.snapshot;
  const project = config;
  const candidates = config.roles[role]?.candidates;
  if (!candidates || !project.capacity.throttle || !snapshot) return selectCandidate(config, role, snapshot, Date.now());
  return withThrottleStore(throttleKey(config, projectId), path => {
    const identity = digest(config, projectId);
    const previous = readThrottleState(path + '.candidates', identity);
    const buckets = candidatePolicyBuckets(project, role, candidates, snapshot, Date.now());
    prepareRemedies(config, snapshot, buckets);
    // Only effective restrictions bind candidate cooldowns until reset.
    for (const bucket of buckets) bucket.levels = bucket.levels.map(level => ({ ...level, recoverPercent: previous.some(reason => reason.key === bucket.key + '/' + level.id
      && (bucket.binding === undefined || reason.binding === bucket.binding) && !reason.visibilityOnly && (reason.strategy === 'stop' || reason.strategy === 'narrow')) ? percentScale + 1 : level.recoverPercent }));
    const now = Date.now();
    const restrictions = evaluateThrottle(buckets, previous, now).reasons;
    const retained = snapshot.source === 'ade' ? untouchedCandidateCooldowns(previous, buckets, now) : [];
    saveThrottleState(path + '.candidates', identity, [...retained, ...restrictions]);
    return selectCandidate(config, role, snapshot, now, restrictions);
  });
}

/** A role can replace only the account/window cooldowns it observed. */
function untouchedCandidateCooldowns(previous: ThrottleReason[], evaluated: ThrottleBucket[], now: number) {
  const evaluatedScopes = new Set(evaluated.map(bucket => JSON.stringify([bucket.binding, bucket.key])));
  return previous.filter(reason => reason.binding?.startsWith('ade:')
    && (reason.reset === null || Date.parse(reason.reset) > now)
    && !evaluatedScopes.has(JSON.stringify([reason.binding, reason.bucket])));
}
