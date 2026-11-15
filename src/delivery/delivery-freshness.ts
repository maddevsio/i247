import { deliveryFreshness } from '../github/github-delivery-freshness.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { liveBaseComparison, type ReadinessConfig } from '../pr/pr-observation.js';

/** Observe again immediately before the merge effect; never mutate the task head. */
export function verifyDeliveryFreshness(settings: ReadinessConfig, pr: number, head: string) {
  if (settings.delivery.freshness === 'head-contains-base') { liveBaseComparison(settings, head); return; }
  const { base, ci } = deliveryFreshness(settings, pr, head);
  if (ci.status !== 'success' || ci.base_sha !== base || !ci.tested_sha) throw new VerbRefusal(`Delivery blocked: merge-result CI required for head ${head} and current base ${base}; retry guarded deliver for PR #${pr} to obtain current-base CI; retain task-impl, review and acceptance`);
  return { base, merge: ci.tested_sha };
}
