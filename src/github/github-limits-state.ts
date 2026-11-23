import { storagePath } from '../platform/storage-path.ts';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { waitForLock } from '../platform/node-lock.ts';
import { VerbRefusal } from '../model/verb-refusal.ts';

export type RequestSlot = { id: string; pid: number; until: number; mutation: boolean };
export type RequestCharge = { at: number; graphql: boolean; mutation: boolean };
export type GithubLimits = { version: 1; nextMutationAt: number; retryAfter: number; backoff: number; slots: RequestSlot[]; history: RequestCharge[] };

export function githubLimitsDirectory() { return join(storagePath(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache')), 'github-requests'); }

function readLimits(path: string): GithubLimits {
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, nextMutationAt: 0, retryAfter: 0, backoff: 60000, slots: [], history: [] };
    throw new VerbRefusal('GitHub request limits state unavailable; inspect cache before retry');
  }
  if (!validLimits(value)) throw new VerbRefusal('GitHub request limits state invalid; inspect cache before retry');
  return value;
}
function nonnegative(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= 0; }
function validLimits(input: unknown): input is GithubLimits {
  const value = input as GithubLimits;
  return value?.version === 1 && [value.nextMutationAt, value.retryAfter, value.backoff].every(nonnegative)
    && Array.isArray(value.slots) && value.slots.every(slot => typeof slot.id === 'string' && Number.isInteger(slot.pid) && slot.pid > 0 && nonnegative(slot.until) && typeof slot.mutation === 'boolean')
    && Array.isArray(value.history) && value.history.every(row => nonnegative(row.at) && typeof row.graphql === 'boolean' && typeof row.mutation === 'boolean');
}

/** Atomic state transitions contain no credentials, URLs, request bodies or actor claims. */
export function changeGithubLimits<T>(change: (state: GithubLimits) => T): T {
  const directory = githubLimitsDirectory();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const { release } = waitForLock(join(directory, 'state.lock'));
  try {
    const path = join(directory, 'state.json');
    const state = readLimits(path);
    const previous = JSON.stringify(state);
    const result = change(state);
    const serialized = JSON.stringify(state);
    if (previous === serialized) return result;
    const temporary = join(directory, `${process.pid}-${randomUUID()}.tmp`);
    writeFileSync(temporary, serialized, { mode: 0o600, flush: true });
    renameSync(temporary, path);
    return result;
  } finally { release(); }
}
