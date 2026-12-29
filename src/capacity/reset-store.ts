import type { ThrottleBucket } from '../throttle/evaluate.js';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { acquireLock } from '../platform/node-lock.js';
import { storagePath } from '../platform/storage-path.js';
import { writeThrottleRecord } from '../throttle/store.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const attempt = z.object({ key: z.string(), window: z.string(), account: z.string(), id: z.string(),
  state: z.enum(['pending', 'reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed']), remaining: z.int().nonnegative(), grant: z.string().optional(), binding: z.string().optional(), recovered: z.boolean().default(false) });
const ledger = z.object({ version: z.literal(1), attempts: z.array(attempt) });
export type ResetLedger = z.infer<typeof ledger>;

/** Global Codex writer: account quotas are shared by projects and checkouts. Hold across await. */
export async function withResetStore<T>(provider: string, operation: (state: ResetLedger, save: () => void) => Promise<T>): Promise<T> {
  const store = openResetStore(provider);
  try { return await operation(store.state, store.save); }
  finally { store.release(); }
}

function openResetStore(provider: string) {
  const directory = resetDirectory();
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const release = acquireLock(join(directory, provider + '.lock.d'));
  if (!release) throw new VerbRefusal('Reset writer busy; retry the same command');
  try {
    const path = join(directory, provider + '.json');
    const state = readLedger(path);
    return { state, release, save: () => writeThrottleRecord(path, state) };
  } catch (error) { release(); throw error; }
}

function readLedger(path: string): ResetLedger {
  try { return ledger.parse(JSON.parse(fs.readFileSync(path, 'utf8'))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, attempts: [] };
    throw new VerbRefusal('Reset ledger invalid or unreadable; reconcile before retry');
  }
}

export function resetAccount(provider: string, identity: string): string {
  // The ledger uses provider-scoped account and credential references to match saved attempts.
  return createHash('sha256').update(provider + '\0' + identity).digest('hex');
}

/** Atomic ledger observations affect planning only; consumption always re-reads under its lock. */
export function limitResetPlans(buckets: ThrottleBucket[]): { provider: string; outcome: string }[] {
  const operations: { provider: string; outcome: string }[] = [];
  const planned = buckets.filter(bucket => bucket.remedy?.order.includes('reset') && !bucket.binding?.startsWith('ade:'));
  if (!planned.length) return operations;
  for (const bucket of planned) {
    const provider = bucket.key.split('/')[0];
    const store = openResetStore(provider);
    try {
      observeWindow(bucket, store.state);
      const account = bucket.binding?.slice(provider.length + 1);
      const last = accountAttempts(store.state, account).at(-1);
      if (last && !operations.some(item => item.provider === provider)) operations.push({ provider, outcome: last.state });
      store.save();
    }
    finally { store.release(); }
  }
  return operations;
}

function observeWindow(bucket: ThrottleBucket, state: ResetLedger) {
  const account = bucket.binding?.slice(bucket.key.split('/')[0].length + 1);
  const attempts = accountAttempts(state, account).filter(attempt => attempt.window.startsWith(bucket.key + '/'));
  if (recoveredQuota(bucket)) {
    for (const attempt of attempts) if (attempt.state !== 'pending') attempt.recovered = true;
  }
  if (!account || attempts.some(attempt => !attempt.recovered) || resetWindowCount(attempts, Date.now()) >= (bucket.remedy!.max ?? 1)) bucket.remedy!.usable = false;
}

function resetDirectory() {
  return join(storagePath(process.env.XDG_CACHE_HOME || join(homedir(), '.cache')), 'quota-resets');
}

export function resetWindowCount(attempts: ResetLedger['attempts'], now: number): number {
  return attempts.filter(attempt => ['pending', 'reset', 'alreadyRedeemed'].includes(attempt.state)
    && !(Date.parse(attempt.window.slice(attempt.window.lastIndexOf('/') + 1)) <= now)).length;
}

function accountAttempts(state: ResetLedger, account: string | undefined) {
  return account === undefined ? [] : state.attempts.filter(attempt => attempt.account === account || attempt.binding === account);
}

function recoveredQuota(bucket: ThrottleBucket) {
  return bucket.fresh && bucket.complete !== false && bucket.remaining !== null && bucket.levels.every(level => bucket.remaining! >= level.recoverPercent);
}
