import { z } from 'zod';
import { ciApi } from './ci-api.js';
import { sha, type CiInput } from './ci-evidence.js';

/** A generated merge is evidence only when both ordered parents match live inputs. */
export function observeMergeResult(root: string, input: CiInput) {
  const pull = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string(), sha }),
    merge_commit_sha: sha.nullable(), mergeable: z.boolean().nullable(), state: z.string() }).parse(ciApi(`${root}/pulls/${input.pr}`));
  if (pull.state !== 'open' || pull.head.sha !== input.sha || pull.mergeable !== true || !pull.merge_commit_sha) return null;
  const branch = z.object({ commit: z.object({ sha }) }).parse(ciApi(`${root}/branches/${encodeURIComponent(pull.base.ref)}`));
  const commit = z.object({ sha, parents: z.array(z.object({ sha })) }).parse(ciApi(`${root}/commits/${pull.merge_commit_sha}`));
  if (branch.commit.sha !== pull.base.sha || commit.sha !== pull.merge_commit_sha || commit.parents.length !== 2
    || commit.parents[0].sha !== branch.commit.sha || commit.parents[1].sha !== input.sha) return null;
  return { merge: commit.sha, head: input.sha, base: branch.commit.sha };
}

export function mergeResultTitle(pr: string, merge: string, head: string, base: string) {
  return `PR #${pr} · merge ${merge} · head ${head} · base ${base} · Checks`;
}
