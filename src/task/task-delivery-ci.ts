import { withDeliveryMarker } from '../delivery/delivery-marker.js';
import type { Actor } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { queueCi } from '../ci/queue-ci.js';
import { observePr } from '../pr/pr-observation.js';
import { prStatus, type PublicationObservations } from '../pr/pr-status.js';
import { requireQueueCi, requireQueueEvidence } from '../delivery/delivery-queue-readiness.js';
import { observeVerb } from './task-verb-context.js';
import { verbInput } from './task-verb-input.js';
import { requireTaskDelivery } from './task-delivery-verbs.js';
import { runTaskVerb } from './task-verbs.js';
import { VerbRefusal } from '../model/verb-refusal.js';

/** Only the explicit delivery candidate obtains current-base CI before the guarded publisher. */
export async function deliverWithCi(config: FactoryConfig, actor: Actor, raw: unknown) {
  const input = verbInput.parse(raw);
  if (input.command !== 'deliver') throw new VerbRefusal('Delivery CI requires deliver');
  const context = observeVerb(config, actor, input);
  requireTaskDelivery(context, input);
  const facts = observePr(context.settings, input.pr);
  return withDeliveryMarker(config.projects[input.projectId], input.pr, facts.pull.head.sha, async () => {
    const observations: PublicationObservations = { ci: new Map(), briefs: new Map() };
    if (context.settings.delivery.freshness === 'merge-result') {
      if (!facts.pull.merged && (facts.pull.draft || facts.pull.state !== 'open')) throw new VerbRefusal('Delivery requires an open, ready PR');
      requireQueueEvidence(input, input, context.settings, facts);
      if (!facts.pull.merged) {
        const ci = await queueCi(config, input.projectId, input.pr, facts.pull.head.sha, facts.pull.head.ref ?? '');
        requireQueueCi({ projectId: input.projectId }, input, ci, facts, prStatus(context.settings, facts));
        observations.ci.set(facts.pull.head.sha, ci);
      }
    }
    return runTaskVerb(config, actor, input, undefined, observations);
  });
}
