import { defaultDeliveryBatchMax } from '../config/delivery-config.js';
import { batchCi } from '../ci/ci-batch.js';
import { ciNext, ciSnapshot } from '../ci/ci.js';
import { runTaskVerb } from '../task/task-verbs.js';
import { GithubRateLimit } from '../github/github-process.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { batchGuard, nextBatchBase } from './delivery-batch-guard.js';
import { prepareBatch, publishBatch, removeBatch, type BatchCandidate } from './delivery-batch-candidate.js';
import { withDeliveryMarker } from './delivery-marker.js';
import type { QueueContext } from './delivery-queue-context.js';
import type { QueueCandidate, queueCandidates } from './delivery-queue-selection.js';
import * as admission from './delivery-batch-admission.js';
import { carryDisplacedRuns } from '../ci/ci-priority-retry.js';
import { deliveryStep, startDeliveryAttempt } from './delivery-step-log.js';
import { observeWithRetry } from './delivery-ci-retry.js';

type Entries = ReturnType<typeof queueCandidates>['entries'];
function reasonOf(error: unknown) {
  return error instanceof VerbRefusal ? error.message : 'Batch outcome uncertain; inspect task-status and retry deliver-queue';
}
function skipped(context: QueueContext, entries: Entries, items: QueueCandidate[], error: unknown) {
  if (error instanceof GithubRateLimit) throw error;
  const next = reasonOf(error);
  for (const item of items) {
    deliveryStep(context.config, { pr: item.pr, issue: item.issue, sha: item.sha, step: 'dropped', reason: next });
    entries.push({ issue: item.issue, pr: item.pr, status: 'skipped', next });
  }
}

export async function deliverBatchQueue(context: QueueContext, items: QueueCandidate[], entries: Entries, serial: (items: QueueCandidate[]) => Promise<void>) {
  const size = context.project.delivery?.batch?.max ?? defaultDeliveryBatchMax;
  let replaced: string | undefined;
  let replacement: BatchCandidate | undefined;
  for (let offset = 0; offset < items.length; offset += size) {
    const selected = items.slice(offset, offset + size);
    const startedAt = new Date().toISOString();

    const recovery: QueueCandidate[] = [];
    const batch = replacement ?? prepareBatch(context, selected, (item, error) => {
      if (error instanceof VerbRefusal && error.message.startsWith('Already merged:')) recovery.push(item);
      else skipped(context, entries, [item], error);
    });
    replacement = undefined;
    await serial(recovery);
    if (!batch) continue;
    if (batch.members.length === 1) { await serial(batch.members); continue; }
    const attempts = new Map(batch.members.map(member => [member.pr, startDeliveryAttempt(context.config, member.pr, member.issue, member.head, 'batch', startedAt)]));
    deliveryStep(context.config, { pr: batch.members[0].pr, issue: batch.members[0].issue, sha: batch.merge,
      step: 'batch-composed', members: batch.members.map(member => member.pr) });
    if (replaced) carryDisplacedRuns(context.config, replaced, batch.merge);
    replaced = undefined;
    let published = false;
    try {
      await markedBatch(context, batch, 0, async () => {
        batchGuard(context, batch, new Set(), batch.base);
        publishBatch(context, batch); published = true;
        const ci = await observeWithRetry(
          () => batchCi(context, batch, context.explicitScope ? undefined : snapshot => admission.expandQueuedBatch(context, batch, items, entries, size, snapshot, (item, error) => skipped(context, entries, [item], error)),
            run => deliveryStep(context.config, { pr: batch.members[0].pr, issue: batch.members[0].issue, sha: batch.merge, step: 'candidate-dispatched', run: run.id })),
          last => ciSnapshotCi(context, batch, last?.run?.id),
          value => value.status === 'unavailable' && value.reason !== 'wait_timeout', value => value.reason,
          reason => deliveryStep(context.config, { pr: batch.members[0].pr, issue: batch.members[0].issue, sha: batch.merge, step: 'retry', reason }),
          Date.now() + context.project.delivery.queue.ciWaitTimeoutMs);
        const greenAt = new Date().toISOString();
        if (ci.status === 'failure') for (const member of batch.members) {
          deliveryStep(context.config, { pr: member.pr, issue: member.issue, sha: member.head,
            step: 'candidate-red', reason: ci.reason, run: ci.run?.id });
        }
        if (ci.status === 'failure' && !context.explicitScope) { await serial(batch.members); removeBatch(context, batch); return; }
        if (ci.status !== 'success') throw new VerbRefusal(`Batch CI ${ci.status}: ${ci.reason}; ${ciNext(ci, batch.ref, String(batch.members[0].pr), context.settings.invocationConfigPath).next}`);
        await mergeBatch(context, batch, ci, entries, attempts, greenAt);
        removeBatch(context, batch);
      });
    } catch (error) {
      if (error instanceof admission.ExpandedBatch) {
        removeBatch(context, batch);
        replaced = batch.merge;
        replacement = error.batch;
        items.splice(offset, selected.length, ...error.batch.members);
        offset -= size;
      } else if (canFallBack(context, error)) {
        await serial(batch.members.filter(item => !entries.some(entry => entry.pr === item.pr)));
        if (published) removeBatch(context, batch);
      } else skipped(context, entries, batch.members.filter(item => !entries.some(entry => entry.pr === item.pr)), error);
    }
  }
}

function canFallBack(context: QueueContext, error: unknown) {
  return !context.explicitScope && error instanceof VerbRefusal && /Batch (member|base|head)/.test(error.message);
}

function ciSnapshotCi(context: QueueContext, batch: BatchCandidate, run?: number) {
  return ciSnapshot(context.config, { project: context.projectId, sha: batch.merge, mode: 'head', ...(run ? { run: String(run) } : {}) });
}

function markedBatch(context: QueueContext, batch: BatchCandidate, index: number, action: () => Promise<void>): Promise<void> {  if (index === batch.members.length) return action();
  const member = batch.members[index];
  return withDeliveryMarker(context.project, member.pr, member.head, () => markedBatch(context, batch, index + 1, action));
}

async function mergeBatch(context: QueueContext, batch: BatchCandidate, ci: Awaited<ReturnType<typeof batchCi>>, entries: Entries, attempts: Map<number, ReturnType<typeof startDeliveryAttempt>>, greenAt: string) {
  let base = batch.base;
  const delivered = new Set<number>();
  for (const member of batch.members) {
    const evidence = { ...ci, batch: { base: batch.base, members: batch.members.map(({ pr, head }) => ({ pr, head })) } };
    const result = runTaskVerb(context.config, context.actor, { command: 'deliver', projectId: context.projectId, issue: member.issue, pr: member.pr }, undefined, {
      ci: new Map([[member.head, evidence]]), briefs: new Map(), scopedDelivery: context.explicitScope,
      deliveryTiming: { ...attempts.get(member.pr)!, greenAt },
      beforeBatchMerge: () => {
        try {
          batchGuard(context, batch, delivered, base);
        } catch (error) {
          if (!(error instanceof VerbRefusal)) throw error;
          throw new VerbRefusal(`Delivery paused after intent for PR #${member.pr}: ${error.message.replace(/^Batch /, '')}. CRD: choose a fresh deliver-queue run or an individual deliver after checking task-status.`);
        }
      },
      batchFreshness: () => {
        batchGuard(context, batch, delivered, base);
        return { base, merge: member.merge, batch: { candidate: batch.merge, run: ci.run!.html_url, position: batch.members.indexOf(member) + 1 } };
      },
    });
    delivered.add(member.pr);
    entries.push({ issue: member.issue, pr: member.pr, status: 'delivered', next: result.next });
    if (result.verification?.warning) throw new VerbRefusal(result.verification.warning);
    base = nextBatchBase(context, member);
  }
}
