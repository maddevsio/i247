import { boardCi } from './board-ci.js';
import { rethrowGithubRateLimit } from './github-process.js';
import { z } from 'zod';
import * as observation from './pr-observation.js';
import { ciSnapshot } from './ci.js';
import type { PublicationObservations } from './pr-publication-types.js';

/** Large connections retain the previous paginated readers and their refusals. */
export function legacyDeliverySnapshot(settings: observation.ReadinessConfig, pr: number, knownCi?: PublicationObservations['ci']) {
  observation.verifyBodyWriter(settings);
  const facts = observation.observePr(settings, pr);
  const head = z.object({ head: z.object({ sha: z.literal(facts.pull.head.sha), ref: z.string(), repo: z.object({ full_name: z.string() }) }) })
    .parse(observation.github(`repos/${settings.repository}/pulls/${pr}`)).head;
  const ci = settings.outcomes.some(row => row.source === 'ci') ? knownCi?.get(head.sha) ?? ciSnapshot(settings, { sha: head.sha }) : null;
  return { facts, head, ci };
}

export function incompleteDeliverySnapshot(error: unknown) {
  return error instanceof z.ZodError && error.issues.some(issue => issue.message === 'Incomplete GraphQL connection');
}

/** Preserve the existing CI result contract when bulk evidence cannot prove identity. */
export function deliveryCi(settings: observation.ReadinessConfig, sha: string, payload: unknown) {
  try { return boardCi(settings, sha, payload); }
  catch (error) {
    rethrowGithubRateLimit(error);
    return ciSnapshot(settings, { sha });
  }
}
