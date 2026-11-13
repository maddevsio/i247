import * as progress from './command-progress.js';
import type { DeliveryForge } from './delivery-forge.js';
import { githubDelivery } from './github-delivery.js';
import type { ReadinessConfig } from './pr-observation.js';
import type { PublicationObservations } from './pr-status.js';
import { VerbRefusal } from './verb-refusal.js';

/** Published exact-head readiness precedes merge; retries observe external outcomes first. */
export function deliverCandidate(settings: ReadinessConfig, pr: number, observations?: PublicationObservations, forge: DeliveryForge = githubDelivery(settings, pr, observations)) {
  progress.commandPhase('readiness');
  const before = forge.readiness();
  progress.commandPhase('merge');
  if (!before.merged) {
    const base = forge.compareBase(before.head.sha);
    if (base.behind) throw new VerbRefusal(`Delivery blocked: behind ${base.ref}: merge origin/${base.ref} and resolve conflicts; rerun CI, task-result`);
    forge.merge(before.head.sha);
  }
  const after = forge.pull();
  if (!after.merged || after.head.sha !== before.head.sha) throw new Error('Merge readback failed or candidate changed; inspect and retry deliver');
  progress.commandPhase('references');
  forge.references(after.base.ref, after.head.sha);
  progress.commandPhase('branch-cleanup');
  const branchCleanup = forge.cleanup(after.head);
  progress.commandPhase('issue-close');
  if (forge.issue().state !== 'closed') forge.close();
  const closed = forge.issue();
  if (closed.state !== 'closed') throw new Error('Issue closure readback failed; retry deliver');
  progress.commandPhase('delivery-record');
  forge.record(after.head.sha, closed.body);
  const refreshError = forge.labels(after.base.ref);
  progress.commandPhase('dependents');
  const { promoted, deferred, discoveryError } = forge.dependents();
  return { promoted, deferred, discoveryError, refreshError, branchCleanup, command: 'deliver', requestId: `deliver-${settings.issue}-${pr}-${after.head.sha}`, head: after.head.sha, merged: true, closed: true, next: `${branchCleanup}; report verified merge and issue closure to the coordinator; ready: ${promoted.map(number => '#' + number).join(', ') || 'none'}` };
}
