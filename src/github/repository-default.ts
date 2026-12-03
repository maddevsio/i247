import { githubSpawn as spawnSync } from './github-process.js';
import { z } from 'zod';

/** Ask GitHub for this checkout's repository default; never guess a branch on failure. */
const defaultBranchSchema = z.object({ default_branch: z.string().min(1) });

export function repositoryDefaultBranch(cwd: string): string {
  const result = spawnSync('gh', ['api', 'repos/{owner}/{repo}'], {
    cwd, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error || result.status !== 0) throw new Error('Repository default branch unavailable');
  return defaultBranchSchema.parse(JSON.parse(result.stdout)).default_branch;
}
