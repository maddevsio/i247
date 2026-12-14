import { namedDeliveryTarget, requireDeliveryTarget } from '../github/delivery-target.js';
import { deliveryFreshness } from './github-delivery-freshness.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { liveBaseComparison, observePull, type ReadinessConfig } from '../pr/observation.js';

/** Observe again immediately before the merge effect; never mutate the task head. */
export function verifyDeliveryFreshness(settings: ReadinessConfig, pr: number, head: string) {
  if (settings.delivery.freshness === 'head-contains-base') {
    const base = liveBaseComparison(settings, head);
    if (namedDeliveryTarget(settings.delivery.targetBranch)) {
      const pull = observePull(settings, pr);
      requireDeliveryTarget(base.ref, pull.base?.ref);
      if (pull.head.sha !== head || base.behind) throw new VerbRefusal(`Delivery candidate changed or is behind ${base.ref}; inspect the live PR and refresh CI`);
    }
    return { base: base.sha, merge: null, ci: null };
  }
  const { base, ci } = deliveryFreshness(settings, pr, head);
  if (ci.status !== 'success' || ci.base_sha !== base || !ci.tested_sha) throw new VerbRefusal(`Delivery blocked: merge-result CI required for head ${head} and current base ${base}; retry guarded deliver for PR #${pr} to obtain current-base CI; retain task-impl, review and acceptance`);
  return { base, merge: ci.tested_sha, ci };
}
