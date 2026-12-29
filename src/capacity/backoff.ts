import { isReadOnlyCapacity } from './observation-mode.js';
import { millisecondsPerSecond } from '../model/time-units.js';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { storagePath } from '../platform/storage-path.js';
import { waitForLock } from '../platform/node-lock.js';
import { QuotaFailure } from './quota.js';

/** Private credential-bound deadlines survive separate capacity invocations. */
export function providerBackoff(provider: string, identity: string, delay?: number): void {
  const configured = process.env.XDG_CACHE_HOME;
  const root = configured && isAbsolute(configured) ? configured : join(homedir(), '.cache');
  const directory = join(storagePath(root), 'provider-backoff');
  // The provider and local identity select a deadline file and its lock before a request.
  const key = createHash('sha256').update(provider + '\0' + identity).digest('hex');
  const path = join(directory, `${key}.json`);
  if (isReadOnlyCapacity()) {
    if (delay === undefined) requireBackoffElapsed(readBackoff(path));
    return;
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { release } = waitForLock(join(directory, `${key}.lock`));
  try {
    const until = readBackoff(path);
    if (delay === undefined) requireBackoffElapsed(until);
    else writeFileSync(path, JSON.stringify(Math.max(until, Date.now() + delay)), { mode: 0o600, flush: true });
  } finally { release(); }
}

function readBackoff(path: string) {
  try {
    const saved: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof saved !== 'number' || !Number.isFinite(saved) || saved < 0) throw new Error('Invalid backoff');
    return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new QuotaFailure('rate_limit_backoff');
    return 0;
  }
}

function requireBackoffElapsed(until: number) {
  if (until > Date.now()) throw new QuotaFailure('rate_limit_backoff');
}

/** Use all valid signals conservatively; a missing signal means a one-minute cooldown. */
const fallbackProviderDelayMs = 60_000;

export function providerDelay(headers: Record<string, string | string[] | undefined>, now = Date.now()): number {
  const retry = String(headers['retry-after'] ?? '');
  let seconds = NaN;
  if (/^\d+(?:\.\d+)?$/.test(retry)) seconds = Number(retry) * millisecondsPerSecond;
  else if (retry.includes(':')) seconds = Date.parse(retry) - now;
  const reset = Number(headers['x-ratelimit-reset']) * millisecondsPerSecond - now;
  const valid = [seconds, reset].filter(value => Number.isFinite(value) && value > 0);
  return valid.length ? Math.max(...valid) : fallbackProviderDelayMs;
}
