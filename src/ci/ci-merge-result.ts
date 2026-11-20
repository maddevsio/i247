import { githubMergeArtifacts } from '../publication/github-merge-result.js';
import { mergeResultRef } from '../delivery/merge-result.js';
import { z } from 'zod';
import { ciApi } from './ci-api.js';
import { sha, type CiInput } from './ci-evidence.js';

const mergePullSchema = z.object({ head: z.object({ sha }), base: z.object({ ref: z.string(), sha }),
  merge_commit_sha: sha.nullable(), mergeable: z.boolean().nullable(), state: z.string() });
const mergeBranchSchema = z.object({ commit: z.object({ sha }) });
const mergeCommitSchema = z.object({ sha, parents: z.array(z.object({ sha })) });

/** A generated merge is evidence only when both ordered parents match live inputs. */
export function observeMergeResult(root: string, input: CiInput) {
  const pull = mergePullSchema.parse(ciApi(`${root}/pulls/${input.pr}`));
  if (pull.state !== 'open' || pull.head.sha !== input.sha || pull.mergeable !== true || !pull.merge_commit_sha) return null;
  const branch = mergeBranchSchema.parse(ciApi(`${root}/branches/${encodeURIComponent(pull.base.ref)}`));
  const commit = mergeCommitSchema.parse(ciApi(`${root}/commits/${pull.merge_commit_sha}`));
  if (commit.sha !== pull.merge_commit_sha || commit.parents.length !== 2 || commit.parents[1].sha !== input.sha) return null;
  const pair = { ref: pull.base.ref, pr: Number(input.pr), head: input.sha, base: branch.commit.sha };
  const retained = githubMergeArtifacts(root.slice('repos/'.length), ciApi).find(item => item.ref === mergeResultRef(pair));
  if (!retained) return { ...pair, merge: commit.parents[0].sha === pair.base ? commit.sha : null };
  const generated = z.object({ sha: z.literal(retained.object.sha), parents: z.array(z.object({ sha })) }).parse(ciApi(`${root}/commits/${retained.object.sha}`));
  return generated.parents.length === 2 && generated.parents[0].sha === pair.base && generated.parents[1].sha === pair.head ? { ...pair, merge: generated.sha } : null;
}

export function mergeResultTitle(pr: string, merge: string, head: string, base: string, short = true) {
  if (short) return mergeResultTitle(pr, merge.slice(0, 7), head.slice(0, 7), base.slice(0, 7), false);
  return `PR #${pr} · merge ${merge} · head ${head} · base ${base} · Checks`;
}
