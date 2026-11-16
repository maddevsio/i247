import { z } from 'zod';
import { ciSnapshot } from '../ci/ci.js';
import { github, observePr, readinessForIssue, type ReadinessConfig } from '../pr/pr-observation.js';
import { requireQueueEvidence } from './delivery-queue-readiness.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { BatchChanged, type BatchCandidate, type BatchPrefix } from './delivery-batch.js';

export type BatchDelivery = { projectId: string; candidate: BatchCandidate; position: number; ci: ReturnType<typeof ciSnapshot>; expectedBase: string };
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const commit = z.object({ sha, parents: z.array(z.object({ sha })), commit: z.object({ tree: z.object({ sha }) }) });

/** Batch freshness proves ordered membership, exact CI and the live prefix before every merge. */
export function verifyBatchFreshness(settings: ReadinessConfig, pr: number, head: string, batch: BatchDelivery) {
  const { candidate, position, expectedBase } = batch;
  const member = candidate.members[position];
  if (!member || member.pr !== pr || member.head !== head || candidate.merge !== candidate.members.at(-1)!.merge) throw new VerbRefusal('Batch member identity changed');
  const root = `repos/${settings.repository}`;
  verifyComposition(candidate, root);
  const repository = z.object({ default_branch: z.string() }).parse(github(root));
  verifyRemaining(settings, batch, repository.default_branch);
  const branch = z.object({ commit: z.object({ sha }) }).parse(github(`${root}/branches/${encodeURIComponent(repository.default_branch)}`));
  if (branch.commit.sha !== expectedBase || position === 0 && expectedBase !== candidate.base) throw new BatchChanged('Batch base moved; recompose against the current base');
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

function verifyRemaining(settings: ReadinessConfig, batch: BatchDelivery, target: string) {
  for (const member of batch.candidate.members.slice(batch.position)) {
    const contract = readinessForIssue(settings, member.issue);
    const facts = observePr(contract, member.pr);
    if (facts.pull.head.sha !== member.head || !batchMemberActive(facts, target)) throw new BatchChanged(`Batch live member #${member.pr} changed; recompose against current membership`);
    try { requireQueueEvidence({ projectId: batch.projectId }, member, contract, facts); }
    catch (error) {
      if (!(error instanceof VerbRefusal)) throw error;
      throw new BatchChanged(`Batch member #${member.pr} is no longer decided: ${error.message}`);
    }
  }
}

export function batchMemberActive(facts: ReturnType<typeof observePr>, target: string) {
  return !facts.pull.merged && facts.pull.state === 'open' && !facts.pull.draft
    && facts.pull.base?.ref === target && facts.metadata?.assignment?.active === true;
}
