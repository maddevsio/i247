import { invocationConfigFlag } from '../config/config-source.js';
import { taskFieldsDriver } from '../task-fields/task-fields-driver.js';
import { liveBaseComparison, observePr, type ReadinessConfig } from '../pr/pr-observation.js';
import { prStatus } from '../pr/pr-status.js';
import { prepareQueueMerge } from '../ci/queue-merge.js';
import { VerbRefusal } from '../model/verb-refusal.js';

import type { QueueContext } from './delivery-queue-context.js';
import { requireQueueEvidence } from './delivery-queue-readiness.js';
import type { QueueCandidate } from './delivery-queue-selection.js';

export function prepareQueueCandidate(context: QueueContext, item: QueueCandidate, contract: ReadinessConfig) {
  const { project, settings } = context;
  const blocker = taskFieldsDriver(project).observeDeliveryAdmission(project, item.issue);
  if (blocker) throw new VerbRefusal(blocker);
  let facts = observePr(contract, item.pr);
  const status = prStatus(contract, facts);
  if (!facts.pull.merged && (facts.pull.state !== 'open' || facts.pull.draft)) throw new VerbRefusal(`${status.owner}: reconcile closed or draft PR #${item.pr}`);
  requireQueueEvidence(context, item, contract, facts);
  if (!facts.pull.merged && contract.delivery.freshness === 'head-contains-base') {
    const base = liveBaseComparison(contract, facts.pull.head.sha);
    if (base.behind) {
      if (!facts.pull.head.ref) throw new VerbRefusal(`${status.owner}: PR branch unknown; reconcile before merge preparation`);
      try {
        prepareQueueMerge({ root: project.root, repository: settings.repository, pr: item.pr, head: facts.pull.head.sha,
          base: base.sha, ref: facts.pull.head.ref, owner: status.owner }, project.delivery.queue);
      } catch (error) {
        if (error instanceof VerbRefusal) throw error;
        throw new VerbRefusal(`${status.owner}: merge preparation or push rejected or uncertain for PR #${item.pr}; i247 task-status${invocationConfigFlag(context.config)} --issue ${item.issue}; reconcile the live head and retained plan before retrying deliver-queue`);
      }
      facts = observePr(contract, item.pr);
      requireQueueEvidence(context, item, contract, facts);
    }
  }
  return { facts, status };
}

