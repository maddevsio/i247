import { withDeliveryMarker } from '../delivery/marker.js';
import type { Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { queueCi } from '../ci/queue-ci.js';
import { observePr } from '../pr/observation.js';
import { prStatus, type PublicationObservations } from '../pr/status.js';
import { requireQueueCi, requireQueueEvidence } from '../delivery/queue-readiness.js';
import { observeVerb } from './verb-context.js';
import { verbInput } from './verb-input.js';
import { deliverTask, requireDeliveryTaskFields, requireTaskDelivery } from './delivery-verbs.js';
import { runTaskVerb } from './verbs.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { startDeliveryAttempt } from '../delivery/step-log.js';

/** Only the explicit delivery candidate obtains current-base CI before the guarded publisher. */
export async function deliverWithCi(config: FactoryConfig, actor: Actor, raw: unknown) {
  const startedAt = new Date().toISOString();
  const input = verbInput.parse(raw);
  if (input.command !== 'deliver') throw new VerbRefusal('Delivery CI requires deliver');
  const context = observeVerb(config, actor, input);
  if (context.completedDelivery) return deliverTask(context, input, { ci: new Map(), briefs: new Map() });
  const labels = config.tasks.driver === 'labels';
  // Observe labels after the CI lookup and before any CI work.
  requireTaskDelivery(context, input, labels);
  const facts = observePr(context.settings, input.pr, labels ? context.issue : undefined);
  return withDeliveryMarker(config, input.pr, facts.pull.head.sha, async () => {
    const observations: PublicationObservations = { ci: new Map(), briefs: new Map() };
    let reuseLabelsAdmission = false;
    if (context.settings.delivery.freshness === 'merge-result') {
      if (!facts.pull.merged && (facts.pull.draft || facts.pull.state !== 'open')) throw new VerbRefusal('Delivery requires an open, ready PR');
      requireQueueEvidence(context, input, context.settings, facts);
      if (!facts.pull.merged) {
        const timing = startDeliveryAttempt(config, input.pr, input.issue, facts.pull.head.sha, 'single', startedAt);
        const candidate = [config, input.projectId, input.pr, facts.pull.head.sha, facts.pull.head.ref ?? ''] as const;
        const ci = await (labels
          ? queueCi(...candidate, undefined, alreadyGreen => {
            requireDeliveryTaskFields(config, input.issue);
            reuseLabelsAdmission = alreadyGreen;
          })
          : queueCi(...candidate));
        observations.deliveryTiming = { ...timing, greenAt: new Date().toISOString() };
        requireQueueCi(context, input, ci, facts, prStatus(context.settings, facts));
        observations.ci.set(facts.pull.head.sha, ci);
      }
    }
    // Keep canonical issue and publication guards fresh. A CI dispatch or wait
    // also requires fresh dependency and priority admission before merging.
    if (reuseLabelsAdmission) return deliverTask(observeVerb(config, actor, input), input, observations, true);
    return runTaskVerb(config, actor, input, undefined, observations);
  });
}
