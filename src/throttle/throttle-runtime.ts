import { limitResetPlans } from '../capacity/capacity-reset-store.js';
import { commandPhase, commandWaiting } from '../platform/command-progress.js';
import { repositoryStorageKey } from '../github/repository-alias.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { capacitySnapshot } from '../capacity/capacity.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import type { FactoryConfig } from '../config/config.js';
import { evaluateThrottle, type ThrottleBucket } from './throttle-evaluate.js';
import { throttleBuckets } from './throttle-observation.js';
import { throttleLines } from './throttle-output.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { readThrottleState, saveThrottleState, withThrottleStore } from './throttle-store.js';
import { throttleSource } from './throttle-source.js';

import { scopeThrottleBuckets, ciThrottleNarrow } from './throttle-roles.js';

import { selectCandidate } from '../capacity/candidate-selection.js';
import { candidateBuckets } from '../capacity/candidate-buckets.js';

type Prepared = { snapshot: CapacitySnapshot; observedAt: number; identity: string };
const observations = new AsyncLocalStorage<Map<string, Prepared>>();

export function throttleKey(config: FactoryConfig, projectId: string): string {
  return projectId + '/' + repositoryStorageKey(config.projects[projectId].githubReadiness?.repository ?? 'undefined');
}

function digest(config: FactoryConfig, projectId: string) {
  return createHash('sha256').update(JSON.stringify([throttleKey(config, projectId), config.projects[projectId].capacity.throttle, config.capacitySource, config.roles, config.profiles])).digest('hex');
}

/** One async observation prepares synchronous domain gates; no routing or background loop. */
export function withThrottle<T>(config: FactoryConfig, projectId: string | undefined, operation: () => T | Promise<T>): T | Promise<T> {
  const ids = projectId === undefined ? Object.keys(config.projects) : [projectId];
  const selected = ids.filter(id => config.projects[id]?.capacity.throttle);
  if (!selected.length) return operation();
  return prepare(config, selected).then(prepared => {
    commandPhase('observe');
    return observations.run(prepared, operation);
  });
}

async function prepare(config: FactoryConfig, ids: string[]) {
  const prepared = new Map<string, Prepared>();
  for (const id of ids) {
    commandPhase('throttle preparation');
    commandWaiting({ what: `capacity observation for ${id}` });
    let snapshot: CapacitySnapshot;
    try { snapshot = await capacitySnapshot(config, id); }
    finally { commandWaiting(null); }
    const identity = digest(config, id);
    const observedAt = Date.now();
    const entry = { snapshot, observedAt, identity };
    evaluatePrepared(config, id, entry);
    prepared.set(digest(config, id), entry);
  }
  return prepared;
}

export function currentThrottle(config: FactoryConfig, projectId: string): ThrottleStatus | undefined {
  if (!config.projects[projectId].capacity.throttle) return undefined;
  const prepared = observations.getStore()?.get(digest(config, projectId));
  if (!prepared) {
    process.stderr.write('notice: throttle observation unavailable; proceed with capacity unknown\n');
    return undefined;
  }
  return evaluatePrepared(config, projectId, prepared);
}

function evaluatePrepared(config: FactoryConfig, projectId: string, prepared: Prepared): ThrottleStatus {
  const project = config.projects[projectId];
  return withThrottleStore(throttleKey(config, projectId), path => {
    const previous = readThrottleState(path, prepared.identity);
    const buckets = throttleBuckets(project.capacity.throttle!, prepared.snapshot, project.policy.capacityFreshMs, Date.now(), prepared.observedAt);
    const resetOperations = prepareRemedies(config, projectId, prepared.snapshot, buckets);
    const status = evaluateThrottle(buckets, previous, Date.now());
    if (resetOperations.length) status.resetOperations = resetOperations;
    saveThrottleState(path, prepared.identity, status.reasons);
    return status;
  });
}

/** Apply the existing identity, role and recorded reset-budget facts before remedy evaluation. */
function prepareRemedies(config: FactoryConfig, projectId: string, snapshot: CapacitySnapshot, buckets: ThrottleBucket[]) {
  scopeThrottleBuckets(config, buckets);
  const bindings = throttleSource(config.projects[projectId].capacity.throttle!, snapshot);
  for (const bucket of buckets) bucket.binding = bindings.find(binding => binding.startsWith(bucket.key.split('/')[0] + ':') && !binding.endsWith(':unbound'));
  return limitResetPlans(buckets);
}

/** Project policy from one observed snapshot for human display; no probe, state write or admission effect. */
export function projectedThrottle(config: FactoryConfig, projectId: string, snapshot: CapacitySnapshot): ThrottleStatus | undefined {
  const project = config.projects[projectId];
  const policy = project?.capacity.throttle;
  if (!policy) return undefined;
  const now = Date.now();
  return evaluateThrottle(throttleBuckets(policy, snapshot, project.policy.capacityFreshMs, now, now), [], now);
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
  if (!Object.values(config.projects).some(project => project.capacity.throttle)) return capacitySnapshot(config, projectId);
  if (projectId === undefined) {
    const snapshot = observations.getStore()?.values().next().value?.snapshot ?? await capacitySnapshot(config);
    const throttling = Object.fromEntries(Object.keys(config.projects).filter(id => config.projects[id].capacity.throttle).map(id => [id, currentThrottle(config, id)]));
    return { ...snapshot, throttling };
  }
  const prepared = observations.getStore()?.get(digest(config, projectId));
  if (!prepared) return capacitySnapshot(config, projectId);
  return { ...prepared.snapshot, throttling: { [projectId]: currentThrottle(config, projectId) } };
}

/** Assignment hints share the invocation observation without another quota request. */
export function candidateLaunch(config: FactoryConfig, projectId: string, role: string) {
  const snapshot = observations.getStore()?.get(digest(config, projectId))?.snapshot;
  const project = config.projects[projectId];
  if (!config.roles[role]?.candidates || !project.capacity.throttle || !snapshot) return selectCandidate(config, projectId, role, snapshot, Date.now());
  return withThrottleStore(throttleKey(config, projectId), path => {
    const identity = digest(config, projectId);
    const previous = readThrottleState(path + '.candidates', identity);
    const buckets = candidateBuckets(project.capacity.throttle!, snapshot, project.policy.capacityFreshMs, Date.now());
    prepareRemedies(config, projectId, snapshot, buckets);
    // Only effective restrictions bind candidate cooldowns until reset.
    for (const bucket of buckets) bucket.levels = bucket.levels.map(level => ({ ...level, recoverPercent: previous.some(reason => reason.key === bucket.key + '/' + level.id
      && !reason.visibilityOnly && (reason.strategy === 'stop' || reason.strategy === 'narrow')) ? 101 : level.recoverPercent }));
    const restrictions = evaluateThrottle(buckets, previous, Date.now()).reasons;
    saveThrottleState(path + '.candidates', identity, restrictions);
    return selectCandidate(config, projectId, role, snapshot, Date.now(), restrictions);
  });
}
