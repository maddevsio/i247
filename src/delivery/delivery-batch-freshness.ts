import { z } from 'zod';
import { ciSnapshot } from '../ci/ci.js';
import { github, type ReadinessConfig } from '../pr/pr-observation.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import type { BatchCandidate, BatchPrefix } from './delivery-batch.js';

export type BatchDelivery = { candidate: BatchCandidate; position: number; ci: ReturnType<typeof ciSnapshot>; expectedBase: string };
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const commit = z.object({ sha, parents: z.array(z.object({ sha })), commit: z.object({ tree: z.object({ sha }) }) });

/** Batch freshness proves ordered membership, exact CI and the live prefix before every merge. */
export function verifyBatchFreshness(settings: ReadinessConfig, pr: number, head: string, batch: BatchDelivery) {
  const { candidate, position, expectedBase } = batch;
  const member = candidate.members[position];
  if (!member || member.pr !== pr || member.head !== head || candidate.merge !== candidate.members.at(-1)!.merge) throw new VerbRefusal('Batch member identity changed');
  const root = `repos/${settings.repository}`;
  verifyComposition(candidate, root);
  const pull = z.object({ state: z.literal('open'), head: z.object({ sha: z.literal(head) }), base: z.object({ ref: z.string() }) }).parse(github(`${root}/pulls/${pr}`));
  const repository = z.object({ default_branch: z.string() }).parse(github(root));
  if (pull.base.ref !== repository.default_branch) throw new VerbRefusal('Batch target branch changed; recompose against the default base');
  const branch = z.object({ commit: z.object({ sha }) }).parse(github(`${root}/branches/${encodeURIComponent(pull.base.ref)}`));
  if (branch.commit.sha !== expectedBase || position === 0 && expectedBase !== candidate.base) throw new VerbRefusal('Batch base moved; recompose against the current base');
  if (position > 0) verifyPrefix(root, expectedBase, candidate.members[position - 1]);
  const ci = ciSnapshot(settings, { sha: candidate.merge, mode: 'head', run: String(batch.ci.run!.id) });
  if (ci.status !== 'success' || ci.run?.run_attempt !== batch.ci.run!.run_attempt || ci.tested_sha !== candidate.merge) throw new VerbRefusal('Batch exact-candidate CI no longer green');
  return { base: expectedBase, merge: member.merge };
}

function verifyComposition(candidate: BatchCandidate, root: string) {
  let parent = candidate.base;
  for (const prefix of candidate.members) {
    const object = commit.parse(github(`${root}/commits/${prefix.merge}`));
    if (prefix.base !== parent || object.sha !== prefix.merge || object.parents.length !== 2 || object.parents[0].sha !== parent
      || object.parents[1].sha !== prefix.head || object.commit.tree.sha !== prefix.tree) throw new VerbRefusal('Batch composition identity changed');
    parent = prefix.merge;
  }
}

function verifyPrefix(root: string, expectedBase: string, prefix: BatchPrefix) {
  const live = commit.parse(github(`${root}/commits/${expectedBase}`));
  if (live.sha !== expectedBase || live.commit.tree.sha !== prefix.tree) throw new VerbRefusal('Batch delivered prefix tree mismatch');
}
