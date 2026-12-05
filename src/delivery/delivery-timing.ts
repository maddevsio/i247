import type { PublicationObservations } from '../pr/pr-publication-types.js';
import type { ReadinessConfig } from '../pr/pr-observation.js';
import type { DeliveryVerification } from './delivery-forge.js';
import type { prepareDeliveryMerge } from './github-delivery-verification.js';
import { deliveryStep, startDeliveryAttempt, type DeliveryStep } from './delivery-step-log.js';

type Candidate = ReturnType<typeof prepareDeliveryMerge>;
type Ci = NonNullable<ReturnType<PublicationObservations['ci']['get']>>;
type Attempt = Pick<DeliveryStep, 'attempt' | 'pr' | 'issue' | 'sha' | 'base' | 'scope'>;
type ObservedCi = { identity: string; at: string };

function ciIdentity(ci: Ci) {
  return JSON.stringify([ci.candidate_sha, ci.base_sha, ci.tested_sha, ci.run?.id, ci.run?.run_attempt]);
}

function recordGreen(root: string, attempt: Attempt, candidate: Candidate, ci: Ci | undefined, observed?: ObservedCi) {
  if (ci?.status !== 'success') return;
  const at = observed?.identity === ciIdentity(ci) ? observed.at : candidate.observedAt;
  deliveryStep({ root }, { ...attempt, step: 'candidate-green', at, tested: ci.tested_sha, run: ci.run?.id, runAttempt: ci.run?.run_attempt, reason: ci.reason });
}

/** One timing attempt is owned by the guarded merge, including calls from either queue route. */
export function deliveryTiming(settings: ReadinessConfig, pr: number, observations: PublicationObservations) {
  const { root, issue } = settings;
  const enteredAt = new Date().toISOString();
  const queued = observations.deliveryTiming;
  const queuedCi = queued && observations.ci.get(queued.head);
  let observed: ObservedCi | undefined;
  let attempt: Attempt | undefined;
  let testedMerge: string | null;
  return {
    observe(head: string) {
      const ci = observations.ci.get(head);
      if (ci?.status !== 'success') return;
      const identity = ciIdentity(ci);
      if (observed?.identity === identity) return;
      const reused = queued?.head === head && queuedCi && ciIdentity(queuedCi) === identity;
      observed = { identity, at: (reused ? queued.greenAt : undefined) ?? new Date().toISOString() };
    },
    start(head: string, candidate: Candidate) {
      if (!root) return;
      const scope = candidate.batch ? 'batch' : 'single';
      const started = queued?.head === head ? queued : startDeliveryAttempt({ root }, pr, issue, head, scope, enteredAt);
      attempt = { pr, issue, sha: head, attempt: started.attempt, base: candidate.base, scope };
      testedMerge = candidate.merge;
      recordGreen(root, attempt, candidate, candidate.ci ?? observations.ci.get(head), observed);
    },
    confirm(mergeCommit: string | null | undefined, verification: DeliveryVerification | null) {
      if (!root || !attempt || !mergeCommit) return;
      const ciApplicable = !verification || verification.status === 'matched'
        && verification.expectedBase === attempt.base && verification.testedMerge === testedMerge;
      deliveryStep({ root }, { ...attempt, step: 'merged', mergeCommit, ciApplicable });
    },
  };
}
