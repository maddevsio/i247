import { withDeliveryMarker } from './delivery-marker.js';
import type { Actor } from '../config/authorization.js';
import { ciSnapshot } from '../ci/ci.js';
import type { FactoryConfig } from '../config/config.js';
import { GithubRateLimit } from '../github/github-process.js';
import { readinessForIssue } from '../pr/pr-observation.js';
import * as queueCiOwner from '../ci/queue-ci.js';
import { runTaskVerb } from '../task/task-verbs.js';
import { VerbRefusal } from '../cli/verb-refusal.js';

import * as queuePreparation from './delivery-queue-candidate.js';
import { queueContext } from './delivery-queue-context.js';
import { requireQueueCi } from './delivery-queue-readiness.js';
import * as queueSelection from './delivery-queue-selection.js';

/** Explicit bounded coordinator batch. Existing publishers retain ownership and retry guards. */
export function deliverQueue(config: FactoryConfig, projectId: string, actor: Actor, max?: number) {
  const context = queueContext(config, projectId, actor, max);
  const { limit, settings } = context;
  const { candidates, entries } = queueSelection.queueCandidates(context);
  const batched = settings.delivery.freshness === 'merge-result' && (context.project.delivery?.batch?.max ?? 3) > 1;
  return (async () => {
    if (batched) await (await import('./delivery-queue-batch.js')).deliverQueueBatch(context, candidates.slice(0, limit), entries);
    for (const item of batched ? [] : candidates.slice(0, limit)) {
      const contract = readinessForIssue(settings, item.issue);
      try {
        const { facts, status } = queuePreparation.prepareQueueCandidate(context, item, contract);
        await withDeliveryMarker(context.project, item.pr, facts.pull.head.sha, async () => {
          const verified = new Map<string, ReturnType<typeof ciSnapshot>>();
          if (!facts.pull.merged || contract.delivery.freshness === 'head-contains-base') {
            const ci = facts.pull.merged ? ciSnapshot(config, { project: projectId, sha: facts.pull.head.sha, pr: String(item.pr) })
              : await queueCiOwner.queueCi(config, projectId, item.pr, facts.pull.head.sha, facts.pull.head.ref ?? '');
            requireQueueCi(context, item, ci, facts, status);
            verified.set(facts.pull.head.sha, ci);
          }
          const delivered = runTaskVerb(config, actor, { command: 'deliver', projectId, issue: item.issue, pr: item.pr }, undefined, { ci: verified, briefs: new Map() });
          entries.push({ issue: item.issue, pr: item.pr, status: 'delivered', next: `Verified merge and issue closure at ${facts.pull.head.sha}${delivered.verification?.warning ? '; ' + delivered.verification.warning : ''}` });
        });
      } catch (error) {
        if (error instanceof GithubRateLimit) throw error;
        entries.push({ issue: item.issue, pr: item.pr, status: 'skipped', next: error instanceof VerbRefusal ? error.message : 'Observation or delivery outcome uncertain; inspect task-status and rerun deliver-queue explicitly' });
      }
    }
    return { kind: 'deliver-queue', project: projectId, entries, delivered: entries.filter(entry => entry.status === 'delivered').length,
      skipped: entries.filter(entry => entry.status === 'skipped').length, remaining: Math.max(0, candidates.length - limit) };
  })();
}

export function renderDeliveryQueue(result: Awaited<ReturnType<typeof deliverQueue>>) {
  return [...result.entries.map(entry => `#${entry.issue} PR ${entry.pr ?? 'unknown'} ${entry.status}: ${entry.next.replace(/[\r\n]+/g, ' ')}`),
    `deliver-queue: delivered ${result.delivered}; skipped ${result.skipped}; remaining ${result.remaining}`, ''].join('\n');
}
