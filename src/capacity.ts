import { githubGraphqlQuota } from './github-graphql.js';
import type { Policy } from './policy.js';
import { githubCore } from './github-process.js';
import { builtinCapacity } from './capacity-native.js';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { capacityResultSchema, externalCapacitySchema, type CapacitySnapshot } from './capacity-schema.js';

type Snapshot = CapacitySnapshot & { detail?: string };

const cacheSchema = z.object({ key: z.string(), stored_at: z.number(), snapshot: capacityResultSchema });

function unknown(source: CapacitySnapshot['source'], reason: CapacitySnapshot['reason']): CapacitySnapshot {
  return { source, status: 'unknown', reason, observed_at: null, freshness: 'unknown', cached: false, products: [] };
}

function age(observed: string | null, now: number): number | null {
  return observed === null ? null : now - Date.parse(observed);
}

function current(snapshot: CapacitySnapshot, now: number, freshMilliseconds: number): CapacitySnapshot {
  const snapshotAge = age(snapshot.observed_at, now);
  if (snapshotAge !== null && (snapshotAge < 0 || snapshotAge > freshMilliseconds)) {
    snapshot.status = 'unknown'; snapshot.reason = 'stale'; snapshot.freshness = 'stale';
  }
  for (const { quota } of snapshot.products) currentQuota(quota, snapshot.freshness, now, freshMilliseconds);
  return snapshot;
}

function collect(source: NonNullable<FactoryConfig['capacitySource']>, freshMilliseconds: number): Snapshot {
  const env = { ...process.env };
  delete env.MAKEFLAGS;
  delete env.MFLAGS;
  delete env.MAKELEVEL;
  let result;
  try {
    result = spawnSync(source.command[0], source.command.slice(1), {
      env, cwd: source.cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 65536, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return unknown('command', 'command_failed');
  }
  if (result.error || result.status !== 0) {
    const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
    return unknown('command', code === 'ETIMEDOUT' ? 'timeout' : code === 'ENOBUFS' ? 'output_limit' : 'command_failed');
  }
  try {
    const input = externalCapacitySchema.parse(JSON.parse(result.stdout));
    const products = input.local_cli.map(entry => ({ ...entry, quota: { ...entry.quota, freshness: entry.quota.freshness ?? null, age_seconds: null } }));
    return current({ source: 'command', status: 'available', reason: null, observed_at: input.generated_at, freshness: 'fresh', cached: false, products }, Date.now(), freshMilliseconds);
  } catch (error) {
    return { ...unknown('command', 'malformed'), detail: error instanceof SyntaxError
      ? 'Capacity source returned invalid JSON' : 'Capacity source JSON does not match the expected schema' };
  }
}

/** Advisory observations only: no model calls, routing or polling. */
export async function capacitySnapshot(config: FactoryConfig, projectId?: string): Promise<Snapshot> {
  if (projectId !== undefined && !Object.hasOwn(config.projects, projectId)) throw new Error('Unknown project');
  const policy = projectId === undefined ? config.policy : config.projects[projectId].policy;
  const core = githubCore();
  const reserve = Math.max(...Object.values(config.projects).map(project => project.capacity.github.reserve));
  const graphql = githubGraphqlQuota();
  const graphqlReserve = Math.max(...Object.values(config.projects).map(project => project.capacity.github.graphqlReserve));
  return { ...await subscriptionCapacity(config, policy), githubGraphql: graphql ? { ...graphql, reserve: graphqlReserve, status: graphql.remaining < graphqlReserve ? 'low' as const : 'available' as const } : null, github: core ? { ...core, reserve, status: core.remaining < reserve ? 'low' as const : 'available' as const } : null };
}

async function subscriptionCapacity(config: FactoryConfig, policy: Policy): Promise<Snapshot> {
  const source = config.capacitySource;
  if (!source) return builtinCapacity(policy.capacityHistoryMs);
  const key = createHash('sha256').update(JSON.stringify([source.command, source.cwd])).digest('hex');
  const now = Date.now();
  try {
    const cache = cacheSchema.parse(JSON.parse(readFileSync(source.cacheFile, 'utf8')));
    if (cache.snapshot.status === 'available' && cache.key === key && now >= cache.stored_at && now - cache.stored_at < policy.capacityReuseMs) {
      return current({ ...cache.snapshot, cached: true }, now, policy.capacityFreshMs);
    }
  } catch { /* Missing or invalid local cache is a cache miss, never capacity evidence. */ }
  const snapshot = collect(source, policy.capacityFreshMs);
  if (snapshot.status !== 'available') return snapshot;
  try {
    mkdirSync(dirname(source.cacheFile), { recursive: true });
    writeFileSync(source.cacheFile, JSON.stringify({ key, stored_at: Date.now(), snapshot }), { mode: 0o600 });
  } catch { /* Cache persistence is optional; capacity remains advisory if storage fails. */ }
  return snapshot;
}

function currentQuota(quota: CapacitySnapshot['products'][number]['quota'], freshness: CapacitySnapshot['freshness'], now: number, freshMilliseconds: number) {
  const providerAge = age(quota.observed_at, now);
  quota.age_seconds = providerAge === null ? null : Math.floor(providerAge / 1000);
  if (quota.status === 'unavailable' && (freshness === 'stale' || providerAge !== null && (providerAge < 0 || providerAge > freshMilliseconds))) quota.freshness = 'last_known';
  if (quota.status !== 'unavailable' && (freshness === 'stale' || providerAge === null || providerAge < 0
    || providerAge > freshMilliseconds || quota.freshness === 'last_known')) {
    quota.status = 'unknown';
    quota.freshness = 'last_known';
  }
  expireQuotaWindows(quota, now);
}

function expireQuotaWindows(quota: CapacitySnapshot['products'][number]['quota'], now: number) {
  for (const pool of quota.pools) {
    for (const window of pool.windows) {
      if (window.resets_at !== null && Date.parse(window.resets_at) <= now) {
        window.state = 'expired_window'; window.remaining_percent = null; window.used_percent = null;
      }
    }
  }
}
