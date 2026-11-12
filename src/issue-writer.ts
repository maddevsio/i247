import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { VerbRefusal } from './verb-refusal.js';

const held = new Set<string>();

/** Cooperating writers on one host share a kernel lock across checkouts and processes. */
export function withIssueWriter<T>(repository: string, issue: number, operation: () => T): T {
  const key = createHash('sha256').update(`${repository.toLowerCase()}/${issue}`).digest('hex');
  if (held.has(key)) throw new VerbRefusal(`Writer busy for ${repository}#${issue}; retry the same command`);
  const directory = join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'project-24-7', 'writers');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fd = openSync(join(directory, key), 'a', 0o600);
  try {
    try {
      // The child inherits this open file description; the parent retains its lock until close.
      execFileSync('flock', ['--exclusive', '--nonblock', '--conflict-exit-code', '2', '3'], { stdio: ['ignore', 'pipe', 'pipe', fd] });
    } catch (error) {
      if ((error as { status?: number }).status === 2) throw new VerbRefusal(`Writer busy for ${repository}#${issue}; retry the same command`);
      throw new VerbRefusal('Writer lock unavailable; install flock and retry the same command');
    }
    held.add(key);
    try { return operation(); } finally { held.delete(key); }
  } finally { closeSync(fd); }
}
