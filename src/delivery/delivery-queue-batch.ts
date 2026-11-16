import { batchCi } from '../ci/ci-batch.js';
import { runTaskVerb } from '../task/task-verbs.js';
import { GithubRateLimit } from '../github/github-process.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { batchGuard, nextBatchBase } from './delivery-batch-guard.js';
import { prepareBatch, publishBatch, removeBatch, type BatchCandidate } from './delivery-batch-candidate.js';
import { withDeliveryMarker } from './delivery-marker.js';
import type { QueueContext } from './delivery-queue-context.js';
import type { QueueCandidate, queueCandidates } from './delivery-queue-selection.js';

type Entries = ReturnType<typeof queueCandidates>['entries'];
function skipped(entries: Entries, item: QueueCandidate, error: unknown) {
  if (error instanceof GithubRateLimit) throw error;
  entries.push({ issue: item.issue, pr: item.pr, status: 'skipped', next: error instanceof VerbRefusal ? error.message : 'Batch outcome uncertain; inspect task-status and retry deliver-queue' });
}

export async function deliverBatchQueue(context: QueueContext, items: QueueCandidate[], entries: Entries, serial: (items: QueueCandidate[]) => Promise<void>) {
  const size = context.project.delivery?.batch?.max ?? 3;
  for (let offset = 0; offset < items.length; offset += size) {
    const selected = items.slice(offset, offset + size);
    if (selected.length === 1) { await serial(selected); continue; }
    const batch = prepareBatch(context, selected, (item, error) => skipped(entries, item, error));
    if (!batch) continue;
    let published = false;
    try {
      await markedBatch(context, batch, 0, async () => {
        batchGuard(context, batch, new Set(), batch.base);
        publishBatch(context, batch); published = true;
        const ci = await batchCi(context, batch);
        if (ci.status === 'failure') { await serial(batch.members); removeBatch(context, batch); return; }
        if (ci.status !== 'success') throw new VerbRefusal(`Batch CI ${ci.status}: ${ci.reason}; inspect before retry`);
        await mergeBatch(context, batch, ci, entries);
        removeBatch(context, batch);
      });
    } catch (error) {
      if (error instanceof VerbRefusal && /Batch (member|base|head)/.test(error.message)) {
        await serial(batch.members.filter(item => !entries.some(entry => entry.pr === item.pr)));
        if (published) removeBatch(context, batch);
      } else for (const item of batch.members.filter(item => !entries.some(entry => entry.pr === item.pr))) skipped(entries, item, error);
    }
  }
}

function markedBatch(context: QueueContext, batch: BatchCandidate, index: number, action: () => Promise<void>): Promise<void> {
  if (index === batch.members.length) return action();
  const member = batch.members[index];
  return withDeliveryMarker(context.project, member.pr, member.head, () => markedBatch(context, batch, index + 1, action));
}

async function mergeBatch(context: QueueContext, batch: BatchCandidate, ci: Awaited<ReturnType<typeof batchCi>>, entries: Entries) {
  let base = batch.base;
  const delivered = new Set<number>();
  for (const member of batch.members) {
    const evidence = { ...ci, batch: { base: batch.base, members: batch.members.map(({ pr, head }) => ({ pr, head })) } };
    const result = runTaskVerb(context.config, context.actor, { command: 'deliver', projectId: context.projectId, issue: member.issue, pr: member.pr }, undefined, {
      ci: new Map([[member.head, evidence]]), briefs: new Map(), batchFreshness: () => {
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
