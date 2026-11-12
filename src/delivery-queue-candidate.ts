import { z } from 'zod';
import { github, observePr, type ReadinessConfig } from './pr-observation.js';
import { prStatus } from './pr-status.js';
import { prepareQueueMerge } from './queue-merge.js';
import { observeDeliveryBlocker } from './task-priority.js';
import { VerbRefusal } from './verb-refusal.js';

import type { QueueContext } from './delivery-queue-context.js';
import { requireQueueEvidence } from './delivery-queue-readiness.js';
import type { QueueCandidate } from './delivery-queue-selection.js';

export function prepareQueueCandidate(context: QueueContext, item: QueueCandidate, contract: ReadinessConfig) {
  const { root, project, settings, projectId } = context;
  const live = z.object({ labels: z.array(z.object({ name: z.string() })) }).parse(github(`${root}/issues/${item.issue}`));
  const blocker = observeDeliveryBlocker(project, live.labels.map(label => label.name));
  if (blocker) throw new VerbRefusal(blocker);
  let facts = observePr(contract, item.pr);
  const status = prStatus(contract, facts);
  if (!facts.pull.merged && (facts.pull.state !== 'open' || facts.pull.draft)) throw new VerbRefusal(`${status.owner}: reconcile closed or draft PR #${item.pr}`);
  requireQueueEvidence(context, item, contract, facts);
  if (!facts.pull.merged) {
    const repository = z.object({ default_branch: z.string().min(1) }).parse(github(root));
    const base = z.object({ commit: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) }).parse(github(`${root}/branches/${encodeURIComponent(repository.default_branch)}`));
    const comparison = z.object({ behind_by: z.number().int().nonnegative() }).parse(github(`${root}/compare/${base.commit.sha}...${facts.pull.head.sha}`));
    if (comparison.behind_by) {
      if (!facts.pull.head.ref) throw new VerbRefusal(`${status.owner}: PR branch unknown; reconcile before merge preparation`);
      try {
        prepareQueueMerge({ root: project.root, repository: settings.repository, pr: item.pr, head: facts.pull.head.sha,
          base: base.commit.sha, ref: facts.pull.head.ref, owner: status.owner }, project.deliveryQueue);
      } catch (error) {
        if (error instanceof VerbRefusal) throw error;
        throw new VerbRefusal(`${status.owner}: merge preparation or push rejected or uncertain for PR #${item.pr}; make -s task-status PROJECT=${projectId} ISSUE=${item.issue}; reconcile the live head and retained plan before retrying deliver-queue`);
      }
      facts = observePr(contract, item.pr);
      requireQueueEvidence(context, item, contract, facts);
    }
  }
  return { facts, status };
}

