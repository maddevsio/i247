import { requireGithubIdentity } from '../github/response-identity.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { ciSnapshot } from '../ci/ci.js';
import { resolve } from 'node:path';
import { prepareMergeResult } from './merge-result.js';
import * as native from '../github/github-process.js';
import type { QueueContext } from './delivery-queue-context.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { z } from 'zod';
import { github, liveBaseComparison, readinessForIssue } from '../pr/pr-observation.js';
import * as queue from './delivery-queue-candidate.js';
import type { QueueCandidate } from './delivery-queue-selection.js';

const batchMember = z.object({ issue: z.int().positive(), pr: z.int().positive(), priority: z.number(), at: z.string(), sha: commitShaSchema,
  head: commitShaSchema, merge: commitShaSchema, baseRef: z.string().min(1) });
type BatchMember = z.infer<typeof batchMember>;
const oid = commitShaSchema;
const batchRefResponse = z.object({ object: z.object({ sha: oid }) });

export const batchCandidate = z.object({ base: oid, ref: z.string(), merge: oid, members: batchMember.array().min(1) });
export type BatchCandidate = z.infer<typeof batchCandidate>;
export type BatchContext = Pick<QueueContext, 'config' | 'project' | 'projectId' | 'settings' | 'root'>;

/** Build an ordered merge chain without moving any admitted PR head. */
export function prepareBatch(context: QueueContext, items: QueueCandidate[], skipped: (item: QueueCandidate, error: unknown) => void): BatchCandidate | null {
  return composeBatch(context, items, skipped, item => {
    const contract = readinessForIssue(context.settings, item.issue);
    const { facts } = queue.prepareQueueCandidate(context, item, contract);
    if (facts.pull.merged) throw new VerbRefusal('Already merged: recover with normal deliver');
    const current = liveBaseComparison(contract, facts.pull.head.sha);
    if (facts.pull.base?.ref !== current.ref) throw new VerbRefusal('Batch requires the default PR base');
    requireBatchCi(context, item, facts.pull.head.sha, current.sha);
    return { base: current.sha, baseRef: current.ref, head: facts.pull.head.sha };
  });
}

export function composeBatch(context: BatchContext, items: QueueCandidate[], skipped: (item: QueueCandidate, error: unknown) => void,
  observe: (item: QueueCandidate) => { base: string; baseRef: string; head: string }) {
  const members: BatchMember[] = [];
  let base = '', merge = '';
  const { project, settings } = context;
  for (const item of items) {
    try {
      const { base: current, baseRef, head } = observe(item);
      if (base && (current !== base || members[0]?.baseRef !== baseRef)) throw new VerbRefusal('Batch base changed during preparation; retry delivery');
      const next = prepareMergeResult({ pr: item.pr, base: merge || current, head }, {
        root: project.root, remote: `https://github.com/${settings.repository}.git`,
        directory: resolve(project.root, project.delivery.queue.stateDirectory), timeout: project.delivery.queue.gitTimeoutMs, localBase: Boolean(merge),
      }, () => {});
      members.push({ ...item, head, merge: next, baseRef });
      base = current; merge = next;
    } catch (error) { skipped(item, error); }
  }
  return members.length ? { base, merge, ref: `i247/batch/${merge}`, members } : null;
}

const batchReferencesSchema = z.array(z.object({ ref: z.string(), object: z.object({ sha: oid }) }));

export function publishBatch(context: BatchContext, batch: BatchCandidate, beforeWrite?: () => void) {
  const target = `refs/heads/${batch.ref}`;
  if (!hasBatchRef(context, batch)) {
    beforeWrite?.();
    native.githubExec('git', ['push', `--force-with-lease=${target}:`, `https://github.com/${context.settings.repository}.git`, `${batch.merge}:${target}`],
    { cwd: context.project.root, encoding: 'utf8', timeout: context.project.delivery.queue.gitTimeoutMs });
  }
  const branch = batchRefResponse.parse(github(`${context.root}/git/ref/heads/${batch.ref}`));
  requireGithubIdentity('batch merge SHA', branch.object.sha, batch.merge);
}

function hasBatchRef(context: BatchContext, batch: BatchCandidate) {
  const refs = batchReferencesSchema.parse(github(`${context.root}/git/matching-refs/heads/${batch.ref}`));
  const retained = refs.find(value => value.ref === `refs/heads/${batch.ref}`);
  if (retained && retained.object.sha !== batch.merge) throw new VerbRefusal('Batch ref changed; reconcile before retry');
  return Boolean(retained);
}

export function removeBatch(context: BatchContext, batch: BatchCandidate, beforeWrite?: () => void) {
  if (beforeWrite && !hasBatchRef(context, batch)) return;
  beforeWrite?.();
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
