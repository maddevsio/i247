import { repositoryStorageKey } from './repository-alias.js';
import { storagePath } from './storage-path.js';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { acquireLock } from './node-lock.js';
import { VerbRefusal } from './verb-refusal.js';

/** Cooperating writers on one host share a directory lock across checkouts and processes. */
export function withIssueWriter<T>(repository: string, issue: number, operation: () => T): T {
  const key = createHash('sha256').update(`${repositoryStorageKey(repository).toLowerCase()}/${issue}`).digest('hex');
  const directory = join(storagePath(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache')), 'writers');
  let release: (() => void) | undefined;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    release = acquireLock(join(directory, key + '.lock.d'));
  } catch {
    throw new VerbRefusal('Writer lock unavailable; check cache directory permissions and retry the same command');
  }
  if (!release) throw new VerbRefusal(`Writer busy for ${repository}#${issue}; retry the same command`);
  try { return operation(); } finally { release(); }
}
