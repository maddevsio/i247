import { spawnSync } from 'node:child_process';
import { z } from 'zod';

/** Ask GitHub for this checkout's repository default; never guess a branch on failure. */
export function repositoryDefaultBranch(cwd = process.cwd()): string {
  const result = spawnSync('gh', ['repo', 'view', '--json', 'defaultBranchRef'], {
    cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('Repository default branch unavailable');
  return z.object({ defaultBranchRef: z.object({ name: z.string().min(1) }) }).parse(JSON.parse(result.stdout)).defaultBranchRef.name;
}
