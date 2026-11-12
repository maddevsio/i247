import { sha } from './github-update-input.js';
import { z } from 'zod';
import { earlierDecisionScopes, requireEarlierDecisions } from './decisions.js';
import { type BodyState } from './github-body.js';
import { github, type ReadinessConfig } from './pr-observation.js';
import { VerbRefusal } from './verb-refusal.js';

export function requireDecisionAssignment(settings: ReadinessConfig, state: BodyState, purpose: string) {
  if (!earlierDecisionScopes(settings, purpose).length) return;
  const publication = state.requests.find(r => r.id === state.progress?.operationId)?.publication;
  if (!publication) throw new VerbRefusal('Current task-result required before later decision assignment');
  const pull = z.object({ head: z.object({ sha }), base: z.object({ sha }).optional() }).parse(github(`repos/${settings.repository}/pulls/${publication.pr}`));
  requireEarlierDecisions(settings, state, purpose, pull.head.sha, pull.base?.sha);
}
