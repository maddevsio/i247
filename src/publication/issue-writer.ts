import { repositoryStorageKey } from '../github/repository-alias.js';
import { storagePath } from '../platform/storage-path.js';
import { createHash } from 'node:crypto';
import { commandWaiting, progressOwner } from '../platform/command-progress.js';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { acquireLock } from '../platform/node-lock.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const writerAdmissionBudgetMs = 120_000;
const writerRetryDelayMs = 250;

const held = new Set<string>();

/** Cooperating writers on one host share a directory lock across checkouts and processes. */
export function withIssueWriter<T>(repository: string, issue: number, operation: () => T): T {
  const key = createHash('sha256').update(`${repositoryStorageKey(repository).toLowerCase()}/${issue}`).digest('hex');
  const directory = join(storagePath(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache')), 'writers');
  const ownerFile = join(directory, key + '.owner.json');
  if (held.has(ownerFile)) {
    reportWriter(ownerFile, repository, issue);
    throw new VerbRefusal(`Writer busy for ${repository}#${issue}: this invocation already owns the writer`);
  }
  const release = waitForWriter(directory, key, ownerFile, repository, issue);
  held.add(ownerFile);
  const unlock = () => {
    try { rmSync(ownerFile, { force: true }); } finally { held.delete(ownerFile); release(); }
  };
  let result: T;
  try {
    writeFileSync(ownerFile, JSON.stringify({ owner: progressOwner(), startedAt: Date.now() }), { mode: 0o600 });
    result = operation();
  } catch (error) {
    unlock();
    throw error;
  }
  if (result instanceof Promise) return result.finally(unlock) as T;
  unlock();
  return result;
}

function waitForWriter(directory: string, key: string, ownerFile: string, repository: string, issue: number) {
  const deadline = performance.now() + writerAdmissionBudgetMs;
  let reported = false;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    for (;;) {
      const release = acquireLock(join(directory, key + '.lock.d'));
      if (release) return release;
      if (performance.now() >= deadline) throw new VerbRefusal(`Writer busy for ${repository}#${issue} after 120s; retry the same command`);
      if (!reported) { reportWriter(ownerFile, repository, issue); reported = true; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)), 0, 0, writerRetryDelayMs);
    }
  } catch (error) {
    if (error instanceof VerbRefusal) throw error;
    throw new VerbRefusal('Writer lock unavailable; check cache directory permissions and retry the same command');
  } finally { if (reported) commandWaiting(null); }
}

function reportWriter(file: string, repository: string, issue: number) {
  let owner = 'unknown';
  let ageMs: number | undefined;
  try {
    const record = JSON.parse(readFileSync(file, 'utf8')) as { owner?: unknown; startedAt?: unknown };
    if (typeof record.owner === 'string' && typeof record.startedAt === 'number') {
      owner = record.owner; ageMs = Math.max(0, Date.now() - record.startedAt);
    }
  } catch { /* An older or initializing writer has no identity observation. */ }
  commandWaiting({ what: `writer lock ${repository}#${issue}`, owner, ageMs });
}
