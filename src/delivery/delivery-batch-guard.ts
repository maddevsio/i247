import { z } from 'zod';
import { github, observePr, readinessForIssue } from '../pr/pr-observation.js';
import { requireQueueEvidence } from './delivery-queue-readiness.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { QueueContext } from './delivery-queue-context.js';
import type { BatchCandidate } from './delivery-batch-candidate.js';

const defaultBranchSchema = z.object({ default_branch: z.string() });
const mergedPullSchema = z.object({ merged: z.literal(true), merge_commit_sha: z.string() });

/** All membership and decisions are observed before EACH irreversible merge. */
const batchBaseSchema = z.object({ commit: z.object({ sha: z.string() }) });

export function batchGuard(context: QueueContext, batch: BatchCandidate, delivered: Set<number>, expectedBase: string) {
  for (const member of batch.members) {
    const contract = readinessForIssue(context.settings, member.issue);
    const facts = observePr(contract, member.pr);
    const completed = delivered.has(member.pr);
    if (facts.pull.head.sha !== member.head || facts.pull.base?.ref !== member.baseRef || facts.pull.merged !== completed || !completed && (facts.pull.state !== 'open' || facts.pull.draft)) {
      throw new VerbRefusal(`Batch member PR #${member.pr} changed; dissolve and requeue the batch`);
    }
    try { requireQueueEvidence(context, member, contract, facts); }
    catch (error) {
      if (!(error instanceof VerbRefusal)) throw error;
      throw new VerbRefusal(`Batch member PR #${member.pr} decisions changed: ${error.message}`);
    }
  }
  const repo = defaultBranchSchema.parse(github(context.root));
  const branch = batchBaseSchema
    .safeParse(github(`${context.root}/branches/${encodeURIComponent(repo.default_branch)}`));
  if (!branch.success || branch.data.commit.sha !== expectedBase) throw new VerbRefusal('Batch base changed; dissolve and requeue the batch');
}

const commitTreeSchema = z.object({ commit: z.object({ tree: z.object({ sha: z.string() }) }) });

/** A changed parent identity is safe only after the preceding delivered tree matches its tested prefix. */
export function nextBatchBase(context: QueueContext, member: BatchCandidate['members'][number]) {
  const pull = mergedPullSchema.parse(github(`${context.root}/pulls/${member.pr}`));
  const tree = commitTreeSchema;
  const expected = tree.parse(github(`${context.root}/commits/${member.merge}`));
  const actual = tree.parse(github(`${context.root}/commits/${pull.merge_commit_sha}`));
  if (expected.commit.tree.sha !== actual.commit.tree.sha) throw new VerbRefusal('Delivered tree differs from tested batch prefix; stop delivery');
  return pull.merge_commit_sha;
}
