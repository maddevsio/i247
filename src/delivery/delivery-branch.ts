import { githubNotFound } from '../github/github-native.js';
import * as githubProcess from '../github/github-process.js';
import { z } from 'zod';
import { github } from '../pr/pr-observation.js';

const branchSchema = z.object({ protected: z.boolean(), commit: z.object({ sha: z.string() }) });

/** Absence is accepted only for GitHub's explicit HTTP 404 response. */
function branch(repository: string, ref: string) {
  try {
    return branchSchema
      .parse(github(`repos/${repository}/branches/${encodeURIComponent(ref)}`));
  } catch (error) {
    if (githubNotFound(error)) return null;
    throw error;
  }
}

/** Remote deletion deliberately avoids gh --delete-branch and local branch operations. */
export function deleteDeliveredBranch(repository: string, head: { ref: string; sha: string; repo: { full_name: string } }, beforeWrite?: () => void) {
  const current = branch(head.repo.full_name, head.ref);
  if (!current) return `Branch ${head.ref} already gone`;
  if (head.repo.full_name !== repository || current.protected) return `Branch ${head.ref} retained: fork or protected branch`;
  if (current.commit.sha !== head.sha) throw new Error('Remote branch changed after merge; inspect before cleanup');
  beforeWrite?.();
  githubProcess.githubExec('gh', ['api', `repos/${repository}/git/refs/heads/${encodeURIComponent(head.ref)}`, '--method', 'DELETE'], {
    encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (branch(repository, head.ref)) throw new Error('Remote branch deletion readback failed; retry deliver');
  return `Deleted remote branch ${head.ref}`;
}
