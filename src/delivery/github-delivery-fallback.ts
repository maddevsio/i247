import { deliveryHeadResponse } from './delivery-pull-schema.js';
import { requireGithubIdentity } from '../github/response-identity.js';
import { boardCi, BoardCiObservationError } from '../board/board-ci.js';
import { CiApiError } from '../ci/ci-api.js';
import { z } from 'zod';
import * as observation from '../pr/pr-observation.js';
import { ciSnapshot } from '../ci/ci.js';
import type { PublicationObservations } from '../pr/pr-publication-types.js';

/** Large connections retain the previous paginated readers and their refusals. */
export function legacyDeliverySnapshot(settings: observation.ReadinessConfig, pr: number, knownCi?: PublicationObservations['ci']) {
  observation.verifyBodyWriter(settings);
  const facts = observation.observePr(settings, pr);
  const { head } = deliveryHeadResponse.parse(observation.github(`repos/${settings.repository}/pulls/${pr}`));
  requireGithubIdentity('candidate head SHA', head.sha, facts.pull.head.sha);
  const ci = settings.outcomes.some(row => row.source === 'ci') && !(facts.pull.merged && settings.delivery.freshness === 'merge-result') ? knownCi?.get(head.sha) ?? ciSnapshot(settings, { sha: head.sha, ...(settings.delivery.freshness !== 'head-contains-base' ? { pr: String(pr) } : {}) }) : null;
  return { facts, head, ci, issueBody: undefined, workflowSafe: false };
}

export function incompleteDeliverySnapshot(error: unknown) {
  return error instanceof z.ZodError && error.issues.some(issue => issue.message === 'Incomplete GraphQL connection');
}

/** Preserve the existing CI result contract when bulk evidence cannot prove identity. */
export function deliveryCi(settings: observation.ReadinessConfig, sha: string, payload: unknown) {
  try { return boardCi(settings, sha, payload); }
  catch (error) {
    if (!(error instanceof z.ZodError || error instanceof BoardCiObservationError || error instanceof CiApiError || error instanceof SyntaxError)) throw error;
    return ciSnapshot(settings, { sha });
  }
}
