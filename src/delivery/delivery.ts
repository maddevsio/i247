import * as progress from '../platform/command-progress.js';
import { publishDeliveryOutcome } from '../publication/github-issue-outcome.js';
import type { BodyState } from '../publication/github-body.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import type { DeliveryForge, DeliveryPull, DeliveryVerification } from './forge.js';
import { githubDelivery } from './github-delivery.js';
import { verifyBodyWriter, type ReadinessConfig } from '../pr/observation.js';
import type { PublicationObservations } from '../pr/status.js';

function readAfterWrite<T>(write: () => void, read: () => T, confirmed: (observed: T) => boolean): T {
  try {
    write();
  } catch (error) {
    const observed = read();
    if (confirmed(observed)) return observed;
    throw error;
  }
  return read();
}

/** Published exact-head readiness precedes merge; retries observe external outcomes first. */
export function deliverCandidate(settings: ReadinessConfig, pr: number, observations?: PublicationObservations, forge: DeliveryForge = githubDelivery(settings, pr, observations)) {
  progress.commandPhase('readiness');
  const before = forge.readiness();
  progress.commandPhase('merge');
  const merged = (pull: typeof before) => pull.merged && pull.head.sha === before.head.sha && pull.base.ref === before.base.ref
    && (before.mergeCommit === undefined || pull.mergeCommit === before.mergeCommit);
  if (!before.merged) forge.freshness(before.head.sha);
  const after = before.merged ? forge.pull() : readAfterWrite(() => forge.merge(before.head.sha, before.base.ref), forge.pull, merged);
  if (!merged(after)) throw new Error('Merge readback failed or candidate changed; inspect and retry deliver');
  const verification = settings.delivery.freshness === 'merge-result' ? forge.verification(after) : null;
  forge.confirmed?.(after, verification);
  progress.commandPhase('issue-close');
  const issueClosed = (issue: ReturnType<DeliveryForge['issue']>) => issue.state === 'closed';
  const closed = issueClosed(forge.issue()) ? forge.issue() : readAfterWrite(forge.close, forge.issue, issueClosed);
  if (closed.state !== 'closed') throw new Error('Issue closure readback failed; retry deliver');
  progress.commandPhase('delivery-record');
  forge.record(after.head.sha, closed.body, after.mergeCommit);
  return finishDelivery(settings, pr, after, verification, forge);
}

/** A durable completion permits only idempotent post-delivery effects. */
export function replayCompletedDelivery(settings: ReadinessConfig, state: BodyState, observations: PublicationObservations) {
  const delivery = state.delivery!;
  const forge = githubDelivery(settings, delivery.pr, observations);
  const pull = forge.pull();
  if (!pull.merged || pull.head.sha !== delivery.sha || !pull.mergeCommit || forge.issue().state !== 'closed') {
    throw new VerbRefusal('Completed delivery no longer matches the closed issue and merged PR head');
  }
  const retained = state.deliveryVerification;
  if (retained && retained.mergeCommit !== pull.mergeCommit) throw new VerbRefusal('Completed delivery merge commit changed');
  const verification = retained && retained.status !== 'pending' ? { ...retained, status: retained.status } : null;
  verifyBodyWriter(settings);
  publishDeliveryOutcome(settings, state, delivery.pr, delivery.sha, pull.mergeCommit);
  return finishDelivery(settings, delivery.pr, pull, verification, forge, true);
}

function finishDelivery(settings: ReadinessConfig, pr: number, after: DeliveryPull, verification: DeliveryVerification | null, forge: DeliveryForge, replay = false) {
  const refreshError = forge.labels(after.base.ref, replay);
  progress.commandPhase('branch-cleanup');
  const branchCleanup = cleanupBranch(forge, after.head);
  progress.commandPhase('dependents');
  const { promoted, deferred, discoveryError } = forge.dependents();
  return { verification, promoted, deferred, discoveryError, refreshError, branchCleanup, command: 'deliver', requestId: `deliver-${settings.issue}-${pr}-${after.head.sha}`, head: after.head.sha, merged: true, closed: true, next: `${branchCleanup}; report verified merge and issue closure to the coordinator; ready: ${promoted.map(number => '#' + number).join(', ') || 'none'}${verification?.warning ? '; ' + verification.warning : ''}` };
}

function cleanupBranch(forge: DeliveryForge, head: Parameters<DeliveryForge['cleanup']>[0]) {
  try {
    return forge.cleanup(head);
  } catch (error) {
    return `Branch ${head.ref} cleanup unconfirmed: ${String(error).split('\n')[0]}`;
  }
}
