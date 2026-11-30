import * as progress from '../platform/command-progress.js';
import type { DeliveryForge, DeliveryPull } from './delivery-forge.js';
import { githubDelivery } from './github-delivery.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import type { PublicationObservations } from '../pr/pr-status.js';

/** Published exact-head readiness precedes merge; retries observe external outcomes first. */
export function deliverCandidate(settings: ReadinessConfig, pr: number, observations?: PublicationObservations, forge: DeliveryForge = githubDelivery(settings, pr, observations)) {
  progress.commandPhase('readiness');
  const before = forge.readiness();
  const after = mergeAndReadback(forge, before, head => forge.freshness(head));
  const verification = settings.delivery.freshness === 'merge-result' ? forge.verification(after) : null;
  const closed = closeAndReadback(forge);
  progress.commandPhase('delivery-record');
  forge.record(after.head.sha, closed.body);
  const refreshError = forge.labels(after.base.ref);
  progress.commandPhase('branch-cleanup');
  const branchCleanup = forge.cleanup(after.head);
  progress.commandPhase('dependents');
  const { promoted, deferred, discoveryError } = forge.dependents();
  return { verification, promoted, deferred, discoveryError, refreshError, branchCleanup, command: 'deliver', requestId: `deliver-${settings.issue}-${pr}-${after.head.sha}`, head: after.head.sha, merged: true, closed: true, next: `${branchCleanup}; report verified merge and issue closure to the coordinator; ready: ${promoted.map(number => '#' + number).join(', ') || 'none'}${verification?.warning ? '; ' + verification.warning : ''}` };
}

/** Observe an uncertain prior merge before another call and verify the selected head afterwards. */
export function mergeAndReadback(forge: Pick<DeliveryForge, 'merge' | 'pull'>, before: DeliveryPull, freshness?: (head: string) => void) {
  progress.commandPhase('merge');
  if (!before.merged) {
    freshness?.(before.head.sha);
    forge.merge(before.head.sha);
  }
  const after = forge.pull();
  if (!after.merged || after.head.sha !== before.head.sha) throw new Error('Merge readback failed or candidate changed; inspect and retry deliver');
  return after;
}

export function closeAndReadback(forge: Pick<DeliveryForge, 'issue' | 'close'>) {
  progress.commandPhase('issue-close');
  if (forge.issue().state !== 'closed') forge.close();
  const closed = forge.issue();
  if (closed.state !== 'closed') throw new Error('Issue closure readback failed; retry deliver');
  return closed;
}
