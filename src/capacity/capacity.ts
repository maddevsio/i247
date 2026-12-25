import { githubGraphqlQuota } from '../github/graphql.js';
import { githubCore } from '../github/process.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { builtinCapacity } from './native.js';
import { validateCapacityOptions, type CapacityOptions } from './source-selection.js';
import { adeCapacity } from './ade-snapshot.js';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { capacityResultSchema, externalCapacitySchema, type CapacitySnapshot } from './schema.js';
import { current } from './freshness.js';
import { cliCommand, nodeEnvironment } from '../runtime/cli-command.js';

type Snapshot = CapacitySnapshot & { detail?: string };

export const capacityCacheSchema = z.object({ key: z.string(), stored_at: z.number(), snapshot: capacityResultSchema });

function unknown(source: CapacitySnapshot['source'], reason: CapacitySnapshot['reason']): CapacitySnapshot {
  return { source, status: 'unknown', reason, observed_at: null, freshness: 'unknown', cached: false, products: [] };
}

function collect(source: NonNullable<FactoryConfig['capacitySource']>, freshMilliseconds: number): Snapshot {
  const env = { ...process.env };
  delete env.MAKEFLAGS;
  delete env.MFLAGS;
  delete env.MAKELEVEL;
  let result;
  try {
    const command = cliCommand(source.command);
    result = spawnSync(command[0], command.slice(1), {
      env: nodeEnvironment(env), cwd: source.cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 65536, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return unknown('command', 'command_failed');
  }
  if (result.error || result.status !== 0) {
    const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ETIMEDOUT') return unknown('command', 'timeout');
    return unknown('command', code === 'ENOBUFS' ? 'output_limit' : 'command_failed');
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
export async function capacitySnapshot(config: FactoryConfig, projectId?: string, options: CapacityOptions = {}): Promise<Snapshot> {
  if (projectId !== undefined && !(config.id === projectId)) throw new Error('Unknown project');
  validateCapacityOptions(options);
  const core = githubCore();
  const reserve = config.capacity.github.reserve;
  const graphql = githubGraphqlQuota();
  const graphqlReserve = config.capacity.github.graphqlReserve;
  return { ...await subscriptionCapacity(config, options), githubGraphql: graphql ? { ...graphql, reserve: graphqlReserve, status: graphql.remaining < graphqlReserve ? 'low' as const : 'available' as const } : null, github: core ? { ...core, reserve, status: core.remaining < reserve ? 'low' as const : 'available' as const } : null };
}

export async function subscriptionCapacity(config: FactoryConfig, options: CapacityOptions = {}): Promise<Snapshot> {
  const policy = config.policy;
  if (options.native) {
    const started = Date.now();
    const snapshot = await builtinCapacity(policy.capacityHistoryMs);
    const refresh = options.refresh ? snapshot.products.map(row => ({
      product: row.product, account: null,
      advanced: row.quota.freshness === 'live' && row.quota.observed_at !== null && Date.parse(row.quota.observed_at) >= started,
    })) : undefined;
    return current({ ...snapshot, source_selection: 'explicit', ...(refresh && { refresh }) }, Date.now(), policy.capacityFreshMs);
  }
  const source = config.capacitySource;
  if (!source || options.ade) return adeCapacity(config, options);
  if (options.refresh) throw new VerbRefusal('Usage refresh requires an ADE-backed capacity source');
  const key = createHash('sha256').update(JSON.stringify([source.command, source.cwd])).digest('hex');
  const now = Date.now();
  try {
    const cache = capacityCacheSchema.parse(JSON.parse(readFileSync(source.cacheFile, 'utf8')));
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
