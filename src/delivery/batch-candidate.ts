import { requireCooperativePr } from '../pr/cooperative-pr.js';
import { queueStatePath } from '../config/local-ignore.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { requireDeliveryTarget } from '../github/delivery-target.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { ciSnapshot } from '../ci/ci.js';
import { prepareMergeResult } from './merge-result.js';
import * as native from '../github/process.js';
import type { QueueContext } from './queue-context.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';
import { github, liveBaseComparison, readinessForIssue } from '../pr/observation.js';
import * as queue from './queue-candidate.js';
import type { QueueCandidate } from './queue-selection.js';

type BatchMember = QueueCandidate & { head: string; merge: string; baseRef: string };
const oid = commitShaSchema;
const batchRefResponse = z.object({ object: z.object({ sha: oid }) });

export type BatchCandidate = { base: string; ref: string; merge: string; members: BatchMember[] };

/** Build an ordered merge chain without moving any admitted PR head. */
export function prepareBatch(context: QueueContext, items: QueueCandidate[], skipped: (item: QueueCandidate, error: unknown) => void): BatchCandidate | null {
  const members: BatchMember[] = [];
  let base = '', merge = '';
  const { project, settings } = context;
  for (const item of items) {
    try {
      const contract = readinessForIssue(settings, item.issue);
      const { facts } = queue.prepareQueueCandidate(context, item, contract);
      if (facts.pull.merged) throw new VerbRefusal('Already merged: recover with normal deliver');
      const currentBase = liveBaseComparison(contract, facts.pull.head.sha, facts.pull.base?.ref);
      const current = currentBase.sha;
      if (base) {
        requireDeliveryTarget(members[0].baseRef, currentBase.ref);
        if (current !== base) throw new VerbRefusal('Batch base changed during preparation; retry delivery');
      }
      const head = facts.pull.head.sha;
      requireBatchCi(context, item, head, current);
      base = current;
      const next = prepareMergeResult({ pr: item.pr, base: merge || base, head }, {
        root: project.root, remote: `https://github.com/${settings.repository}.git`,
        directory: queueStatePath(project.root, project.delivery.queue), timeout: project.delivery.queue.gitTimeoutMs,
      }, () => {});
      members.push({ ...item, head, merge: next, baseRef: currentBase.ref }); merge = next;
    } catch (error) { skipped(item, error); }
  }
  return members.length ? { base, merge, ref: `i247/batch/${merge}`, members } : null;
}

const batchReferencesSchema = z.array(z.object({ ref: z.string(), object: z.object({ sha: oid }) }));

export function publishBatch(context: QueueContext, batch: BatchCandidate) {
  for (const member of batch.members) requireCooperativePr(context.config, member.pr, member.issue);
  const target = `refs/heads/${batch.ref}`;
  const refs = batchReferencesSchema
    .parse(github(`${context.root}/git/matching-refs/heads/${batch.ref}`));
  const retained = refs.find(value => value.ref === target);
  if (retained && retained.object.sha !== batch.merge) throw new VerbRefusal('Batch ref changed; reconcile before retry');
  if (!retained) native.githubExec('git', ['push', `--force-with-lease=${target}:`, `https://github.com/${context.settings.repository}.git`, `${batch.merge}:${target}`],
    { cwd: context.project.root, encoding: 'utf8', timeout: context.project.delivery.queue.gitTimeoutMs });
  const branch = batchRefResponse.parse(github(`${context.root}/git/ref/heads/${batch.ref}`));
  requireGithubIdentity('batch merge SHA', branch.object.sha, batch.merge);
}

export function removeBatch(context: QueueContext, batch: BatchCandidate) {
  for (const member of batch.members) requireCooperativePr(context.config, member.pr, member.issue);
  native.githubExec('git', ['push', `--force-with-lease=refs/heads/${batch.ref}:${batch.merge}`, `https://github.com/${context.settings.repository}.git`, `:refs/heads/${batch.ref}`],
    { cwd: context.project.root, encoding: 'utf8', timeout: context.project.delivery.queue.gitTimeoutMs });
}

/** A known failed member cannot borrow a peer's batch verification. Missing CI may be replaced by batch CI. */
function requireBatchCi(context: QueueContext, item: QueueCandidate, head: string, base: string) {
  const ci = ciSnapshot(context.config, { project: context.projectId, sha: head, pr: String(item.pr) });
  if (ci.status === 'failure' && ci.candidate_sha === head && ci.base_sha === base) {
    throw new VerbRefusal(`PR #${item.pr} has failed CI for current head and base; implementer: inspect ${ci.run!.html_url}, repair and publish new evidence before batch admission`);
  }
}
