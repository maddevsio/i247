import { sha } from './github-update-input.js';
import { z } from 'zod';
import { earlierDecisionScopes, requireEarlierDecisions } from '../publication/decisions.js';
import { type BodyState } from '../publication/github-body.js';
import { github, type ReadinessConfig } from '../pr/observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';

export function requireDecisionAssignment(settings: ReadinessConfig, state: BodyState, purpose: string, exactCheckout = false) {
  if (!exactCheckout && !settings.workflow && !earlierDecisionScopes(settings, purpose).length) return;
  const publication = state.requests.find(r => r.id === state.progress?.operationId)?.publication;
  if (!publication) throw new VerbRefusal('Current task-impl required before later decision assignment');
  const pull = assignmentPullSchema.parse(github(`repos/${settings.repository}/pulls/${publication.pr}`));
  requireEarlierDecisions(settings, state, purpose, pull.head.sha, pull.base?.sha);
  return pull.head.sha;
}

const assignmentPullSchema = z.object({ head: z.object({ sha }), base: z.object({ sha }).optional() });
