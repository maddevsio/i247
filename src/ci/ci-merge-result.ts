import { abbreviateCommitSha, mergeParentCount } from '../model/git-identity.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { githubMergeArtifacts } from '../publication/github-merge-result.js';
import { mergeResultRef } from '../delivery/merge-result.js';
import { z } from 'zod';
import { ciApi } from './ci-api.js';
import { sha, type CiInput } from './ci-evidence.js';


const mergePullSchema = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string(), sha }),
  merge_commit_sha: sha.nullable(), mergeable: z.boolean().nullable(), state: z.string() });
const mergeBranchSchema = z.object({ commit: z.object({ sha }) });
const mergeCommitSchema = z.object({ sha, parents: z.array(z.object({ sha })) });

export function observeBaseBranch(root: string, ref: string) {
  return mergeBranchSchema.parse(ciApi(`${root}/branches/${encodeURIComponent(ref)}`)).commit.sha;
}

/** A generated merge is evidence only when both ordered parents match live inputs. */
export function observeMergeResult(root: string, input: CiInput) {
  const pull = mergePullSchema.parse(ciApi(`${root}/pulls/${input.pr}`));
  if (pull.state !== 'open' || pull.head.sha !== input.sha || pull.mergeable !== true || !pull.merge_commit_sha) return null;
  const base = observeBaseBranch(root, pull.base.ref);
  const commit = mergeCommitSchema.parse(ciApi(`${root}/commits/${pull.merge_commit_sha}`));
  if (commit.sha !== pull.merge_commit_sha || commit.parents.length !== mergeParentCount || commit.parents[1].sha !== input.sha) return null;
  const pair = { ref: pull.base.ref, pr: Number(input.pr), head: input.sha, base };
  const retained = githubMergeArtifacts(root.slice('repos/'.length), ciApi).find(item => item.ref === mergeResultRef(pair));
  if (!retained) return { ...pair, merge: commit.parents[0].sha === pair.base ? commit.sha : null };
  const generated = mergeCommitSchema.parse(ciApi(`${root}/commits/${retained.object.sha}`));
  requireGithubIdentity('commit SHA', generated.sha, retained.object.sha);
  return generated.parents.length === mergeParentCount && generated.parents[0].sha === pair.base && generated.parents[1].sha === pair.head ? { ...pair, merge: generated.sha } : null;
}

export function mergeResultTitle(pr: string, merge: string, head: string, base: string, short = true) {
  if (short) return mergeResultTitle(pr, abbreviateCommitSha(merge), abbreviateCommitSha(head), abbreviateCommitSha(base), false);
  return `PR #${pr} · merge ${merge} · head ${head} · base ${base} · Checks`;
}
