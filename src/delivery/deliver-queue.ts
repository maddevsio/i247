import { cleanBaseCi } from '../ci/clean-base-ci.js';
import { defaultDeliveryBatchMax } from '../config/delivery-config.js';
import * as queueCiOwner from '../ci/queue-ci.js';
import type { Actor } from '../config/authorization.js';
import { ciSnapshot } from '../ci/ci.js';
import type { FactoryConfig } from '../config/config.js';
import { deliverBatchQueue } from './delivery-queue-batch.js';
import { deliveryStep, startDeliveryAttempt, type DeliveryStep } from './delivery-step-log.js';
import { GithubRateLimit } from '../github/github-process.js';
import type { PublicationObservations } from '../pr/pr-status.js';
import { observeWithRetry } from './delivery-ci-retry.js';
import { queueContext, type QueueContext } from './delivery-queue-context.js';
import * as queueSelection from './delivery-queue-selection.js';
import { readinessForIssue } from '../pr/pr-observation.js';
import { requireQueueCi } from './delivery-queue-readiness.js';
import { runTaskVerb } from '../task/task-verbs.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { withDeliveryMarker } from './delivery-marker.js';
import * as queuePreparation from './delivery-queue-candidate.js';

type QueueCandidate = queueSelection.QueueCandidate;

/** Explicit bounded coordinator batch. Existing publishers retain ownership and retry guards. */
export function deliverQueue(config: FactoryConfig, projectId: string, actor: Actor, max?: number, adopted?: () => void, selectedIssues?: readonly number[]) {
  const context = queueContext(config, projectId, actor, max, selectedIssues);
  adopted?.();
  const { limit, settings } = context;
  const { candidates, entries } = queueSelection.queueCandidates(context);
  return (async () => {
    const selected = candidates.slice(0, limit);
    if (settings.delivery.freshness === 'merge-result' && (context.project.delivery?.batch?.max ?? defaultDeliveryBatchMax) > 1) {
      const unique = selected.filter((item, index) => selected.findIndex(peer => peer.pr === item.pr) === index);
      const repeated = selected.filter(item => !unique.includes(item));
      await deliverBatchQueue(context, unique, entries, items => deliverSerial(context, items, entries));
      await deliverSerial(context, repeated, entries);
    } else await deliverSerial(context, selected, entries);
    return { kind: 'deliver-queue', project: projectId, entries, delivered: entries.filter(entry => entry.status === 'delivered').length,
      skipped: entries.filter(entry => entry.status === 'skipped').length, remaining: Math.max(0, candidates.length - limit) };
  })();
}

export function renderDeliveryQueue(result: Awaited<ReturnType<typeof deliverQueue>>) {
  return [...result.entries.map(entry => `#${entry.issue} PR ${entry.pr ?? 'unknown'} ${entry.status}: ${entry.next.replace(/[\r\n]+/g, ' ')}`),
    `deliver-queue: delivered ${result.delivered}; skipped ${result.skipped}; remaining ${result.remaining}`, ''].join('\n');
}

async function deliverSerial(context: QueueContext, candidates: QueueCandidate[], entries: ReturnType<typeof queueSelection.queueCandidates>['entries']) {
  const { config, projectId, settings, actor } = context;
  for (const item of candidates) {
    const startedAt = new Date().toISOString();
    const step = (name: string, extra: Partial<Omit<DeliveryStep, 'at' | 'pr' | 'issue' | 'sha' | 'step'>> = {}) =>
      deliveryStep(config, { pr: item.pr, issue: item.issue, sha: item.sha, step: name, ...extra });
    const contract = readinessForIssue(settings, item.issue);
    try {
      const { facts, status } = queuePreparation.prepareQueueCandidate(context, item, contract);
      const head = facts.pull.head.sha;
      const candidateStartedAt = head === item.sha ? startedAt : new Date().toISOString();
      const deliveryTiming: PublicationObservations['deliveryTiming'] = facts.pull.merged ? undefined
        : startDeliveryAttempt(config, item.pr, item.issue, head, 'single', candidateStartedAt);
      await withDeliveryMarker(context.project, item.pr, facts.pull.head.sha, async () => {
        const verified = new Map<string, ReturnType<typeof ciSnapshot>>();
        if (!facts.pull.merged || contract.delivery.freshness === 'head-contains-base') {
          const observe = () => facts.pull.merged ? ciSnapshot(config, { project: projectId, sha: facts.pull.head.sha, pr: String(item.pr) })
            : queueCandidateCi(context, contract, facts, run => step('candidate-dispatched', { run: run.id }));
          const reread = (last: ReturnType<typeof ciSnapshot> | undefined) => ciSnapshot(config, { project: projectId, sha: facts.pull.head.sha,
            pr: String(item.pr), ...(last?.run ? { run: String(last.run.id) } : {}) });
          const ci = await observeWithRetry(observe, reread, value => value.status === 'unavailable' && value.reason !== 'wait_timeout',
            value => value.reason, reason => step('retry', { reason }), Date.now() + context.project.delivery.queue.ciWaitTimeoutMs);
          if (deliveryTiming) deliveryTiming.greenAt = new Date().toISOString();
          if (ci.status === 'failure') step('candidate-red', { reason: ci.reason, run: ci.run?.id });
          if (!(facts.pull.merged && contract.delivery.carryCiAcrossCleanBaseMerge && ci.status === 'no-run')) {
            requireQueueCi(context, item, ci, facts, status);
          }
          verified.set(facts.pull.head.sha, ci);
        }
        const delivered = runTaskVerb(config, actor, { command: 'deliver', projectId, issue: item.issue, pr: item.pr }, undefined, { ci: verified, briefs: new Map(), scopedDelivery: context.explicitScope, deliveryTiming });
        entries.push({ issue: item.issue, pr: item.pr, status: 'delivered', next: `Verified merge and issue closure at ${facts.pull.head.sha}; ${delivered.branchCleanup}${delivered.verification?.warning ? '; ' + delivered.verification.warning : ''}` });
      });
    } catch (error) {
      if (error instanceof GithubRateLimit) throw error;
      const next = error instanceof VerbRefusal ? error.message : 'Observation or delivery outcome uncertain; inspect task-status and rerun deliver-queue explicitly';
      step('dropped', { reason: next });
      entries.push({ issue: item.issue, pr: item.pr, status: 'skipped', next });
    }
  }
}

async function queueCandidateCi(context: QueueContext, contract: Parameters<typeof cleanBaseCi>[0], facts: Parameters<typeof cleanBaseCi>[1], onRun: (run: NonNullable<ReturnType<typeof ciSnapshot>['run']>) => void) {
  const { config, projectId } = context;
  const { number, head } = facts.pull;
  if (contract.delivery.carryCiAcrossCleanBaseMerge && contract.delivery.freshness === 'head-contains-base') {
    const observed = ciSnapshot(config, { project: projectId, sha: head.sha, pr: String(number) });
    const carried = cleanBaseCi(contract, facts, observed);
    if (carried) return carried;
  }
  return queueCiOwner.queueCi(config, projectId, number, head.sha, head.ref ?? '', onRun);
}
