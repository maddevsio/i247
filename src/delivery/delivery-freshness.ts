import { ciSnapshot } from '../ci/ci.js';
import { VerbRefusal } from '../cli/verb-refusal.js';
import { liveBaseComparison, type ReadinessConfig } from '../pr/pr-observation.js';

/** Observe again immediately before the merge effect; never mutate the task head. */
export function verifyDeliveryFreshness(settings: ReadinessConfig, pr: number, head: string) {
  const base = liveBaseComparison(settings, head);
  if (settings.delivery.freshness === 'head-contains-base') {
    if (base.behind) throw new VerbRefusal(`Delivery blocked: behind ${base.ref}: merge origin/${base.ref} and resolve conflicts; rerun CI, task-impl`);
    return;
  }
  const ci = ciSnapshot(settings, { sha: head, pr: String(pr), mode: 'merge-result' });
  if (ci.status !== 'success' || ci.base_sha !== base.sha || !ci.tested_sha) throw new VerbRefusal(`Delivery blocked: merge-result CI required for head ${head} and current base ${base.sha}; retry guarded deliver for PR #${pr} to obtain current-base CI; retain task-impl, review and acceptance`);
  return { base: base.sha, merge: ci.tested_sha };
}
