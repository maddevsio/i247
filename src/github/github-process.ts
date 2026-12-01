import { millisecondsPerSecond } from '../model/time-units.js';
import { progressWait } from '../platform/progress-wait.js';
import { commandAccounting } from './github-accounting.js';
export { withGithubCommand } from './github-accounting.js';
import { githubRequest } from './github-request.js';
import { githubRefusal, refusalDelay } from './github-limit-response.js';
import { GithubTransient } from './github-limit-error.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { ExecFileSyncOptionsWithStringEncoding, SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { githubNativeExec as execFileSync, githubNativeSpawn as spawnSync, githubNativeDownload } from './github-native.js';
import { z } from 'zod';

const isoHourStart = 11;
const isoMinuteEnd = 16;
const viewerArgCount = 2;
const readRetryStepMs = 10_000;
const lastReadRetryAttempt = 2;
const uncertainWriteDelayMs = 30_000;

const quotaEnvelope = z.object({ resources: z.record(z.string(), z.unknown()) });
const quotaWindow = z.object({ remaining: z.int().nonnegative(), limit: z.int().positive(), reset: z.int().nonnegative() });

/** This endpoint does not consume the core quota; failures remain unknown. */
export function githubQuota(resource = 'core') {
  try {
    const result = spawnSync('gh', ['api', '--hostname', 'github.com', 'rate_limit'], {
      encoding: 'utf8', timeout: 30000, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0) return null;
    const envelope = quotaEnvelope.parse(JSON.parse(result.stdout));
    const core = quotaWindow.parse(envelope.resources[resource]);
    return { remaining: core.remaining, limit: core.limit, resets_at: new Date(core.reset * millisecondsPerSecond).toISOString() };
  } catch { return null; }
}

/** Both capacity and admission use the same credentials and conservative window observation. */
export function githubCore() {
  const first = githubQuota();
  const second = githubQuota();
  if (!first || !second) return null;
  return first.resets_at !== second.resets_at && first.remaining < second.remaining ? first : second;
}

export { GithubRateLimit, GithubTransient } from './github-limit-error.js';
import { GithubRateLimit } from './github-limit-error.js';

export function rethrowGithubRateLimit(error: unknown) {
  if (error instanceof VerbRefusal) throw error;
}

function checkRateLimit(stderr: unknown) {
  if (!/\b(?:403|429)\b/.test(String(stderr)) || !/rate.?limit/i.test(String(stderr))) return;
  const core = githubCore();
  throw new GithubRateLimit(`GitHub rate limit: ${core?.remaining ?? 'unknown'} left, resets ${core?.resets_at.slice(isoHourStart, isoMinuteEnd) ?? 'unknown'}`);
}

/** Keep subprocess failures private until the CLI renders a sanitized refusal. */
export function githubExec(command: string, args: readonly string[], options: ExecFileSyncOptionsWithStringEncoding): string {
  const counts = commandAccounting();
  const viewer = command === 'gh' && args.length === viewerArgCount && args[0] === 'api' && args[1] === 'user';
  if (viewer && counts?.viewer !== undefined) return counts.viewer;
  const request = githubRequest(args, String(options.input ?? ''));
  const read = command === 'gh' && args[0] === 'api' && !request.mutation;
  for (let attempt = 0; ; attempt++) {
    try {
      const result = execFileSync(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
      if (viewer && counts) counts.viewer = result;
      return result;
    } catch (error) {
      retryRead(error, read, attempt, command === 'gh', request);
    }
  }
}

export function githubSpawn(command: string, args: readonly string[], options: SpawnSyncOptionsWithStringEncoding) {
  const result = spawnSync(command, args, options);
  if (result.status !== 0) checkRateLimit(result.stderr);
  return result;
}

function retryRead(error: unknown, read: boolean, attempt: number, github: boolean, request: ReturnType<typeof githubRequest>) {
  if (request.transport !== 'GraphQL') checkRateLimit((error as { stderr?: unknown }).stderr);
  const observation = githubRefusal(error, request, true);
  if (!github || !observation.transient) throw error;
  const backoff = readRetryStepMs * (attempt + 1);
  const delay = refusalDelay(observation.header, read ? backoff : uncertainWriteDelayMs, Date.now());
  if (!read || attempt === lastReadRetryAttempt || delay > backoff) throw new GithubTransient(`GitHub temporarily unavailable; retry the same command after ${Math.ceil(delay / millisecondsPerSecond)}s (observe the outcome before repeating a write)`, delay);
  progressWait(delay, `GitHub retry/backoff retry-after ${delay / millisecondsPerSecond}s`);
}

/** Binary attachments carry no GitHub API credentials or inferred core cost. */
export function githubDownload(url: URL) { return githubNativeDownload(url); }
