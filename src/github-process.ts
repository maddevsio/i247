import { AsyncLocalStorage } from 'node:async_hooks';
import { VerbRefusal } from './verb-refusal.js';
import { execFileSync, spawnSync, type ExecFileSyncOptionsWithStringEncoding, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { z } from 'zod';

const coreSchema = z.object({ resources: z.object({ core: z.object({
  remaining: z.number().int().nonnegative(), limit: z.number().int().positive(), reset: z.number().int().nonnegative(),
}) }) });

/** This endpoint does not consume the core quota; failures remain unknown. */
export function githubQuota(resource = 'core') {
  try {
    countCall('gh', ['api', 'rate_limit']);
    const result = spawnSync('gh', ['api', '--hostname', 'github.com', 'rate_limit'], {
      encoding: 'utf8', timeout: 30000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0) return null;
    const core = coreSchema.parse({ resources: { core: JSON.parse(result.stdout).resources[resource] } }).resources.core;
    return { remaining: core.remaining, limit: core.limit, resets_at: new Date(core.reset * 1000).toISOString() };
  } catch { return null; }
}

/** Both capacity and admission use the same credentials and conservative window observation. */
export function githubCore() {
  const first = githubQuota();
  const second = githubQuota();
  if (!first || !second) return null;
  return first.resets_at !== second.resets_at && first.remaining < second.remaining ? first : second;
}

export class GithubRateLimit extends VerbRefusal {}

export function rethrowGithubRateLimit(error: unknown) {
  if (error instanceof VerbRefusal) throw error;
}

function checkRateLimit(stderr: unknown) {
  if (!/\b(?:403|429)\b/.test(String(stderr)) || !/rate.?limit/i.test(String(stderr))) return;
  const core = githubCore();
  throw new GithubRateLimit(`GitHub rate limit: ${core?.remaining ?? 'unknown'} left, resets ${core?.resets_at.slice(11, 16) ?? 'unknown'}`);
}

/** Keep subprocess failures private until the CLI renders a sanitized refusal. */
export function githubExec(command: string, args: readonly string[], options: ExecFileSyncOptionsWithStringEncoding): string {
  const counts = commands.getStore();
  const viewer = command === 'gh' && args.length === 2 && args[0] === 'api' && args[1] === 'user';
  if (viewer && counts?.viewer !== undefined) return counts.viewer;
  const method = args.indexOf('--method');
  const read = command === 'gh' && args[0] === 'api' && (method === -1 || args[method + 1] === 'GET');
  for (let attempt = 0; ; attempt++) {
    countCall(command, args);
    try {
      const result = execFileSync(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
      if (viewer && counts) counts.viewer = result;
      return result;
    } catch (error) {
      retryRead(error, read, attempt, args[1] === 'graphql');
    }
  }
}

export function githubSpawn(command: string, args: readonly string[], options: SpawnSyncOptionsWithStringEncoding) {
  countCall(command, args);
  const result = spawnSync(command, args, options);
  if (result.status !== 0) checkRateLimit(result.stderr);
  return result;
}

const commands = new AsyncLocalStorage<{ calls: number; writes: number; viewer?: string }>();

/** Each invocation owns its counters and viewer observation, including asynchronous CI waits. */
export function withGithubCommand(action: () => void | Promise<void>) {
  return commands.run({ calls: 0, writes: 0 }, () => {
    const report = () => {
      const counts = commands.getStore()!;
      process.stderr.write(`github calls: ${counts.calls} (writes ${counts.writes})\n`);
    };
    try {
      const result = action();
      if (result) return result.finally(report);
    } catch (error) { report(); throw error; }
    report();
  });
}

function countCall(command: string, args: readonly string[]) {
  const counts = commands.getStore();
  if (command !== 'gh' || !counts) return;
  counts.calls++;
  const writes = args[0] === 'api' ? args.includes('--method') && !args.includes('GET') : args[1] === 'merge' || args[1] === 'close';
  if (writes) counts.writes++;
}

function retryRead(error: unknown, read: boolean, attempt: number, graphql: boolean) {
  const stderr = (error as { stderr?: unknown }).stderr;
  if (!graphql) checkRateLimit(stderr);
  const status = String(stderr).match(/HTTP (500|502|503|504)\b/)?.[1];
  const timeout = /ETIMEDOUT|timed? out|timeout|TLS handshake/i.test(String(stderr) + String((error as Error).message));
  if (!read || (!status && !timeout)) throw error;
  if (attempt === 2) throw new VerbRefusal(`GitHub unavailable (${status ? `HTTP ${status}` : 'network timeout'}); retry the same command`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (attempt + 1));
}
