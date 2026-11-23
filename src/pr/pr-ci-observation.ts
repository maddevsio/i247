import type { CiJob } from '../ci/ci-evidence.js';
import { ciSnapshot } from '../ci/ci.js';
import type { PrObservation, ReadinessConfig } from './pr-observation.js';
import type { PublicationObservations } from './pr-publication-types.js';

export function observeCi(config: ReadinessConfig, facts: PrObservation, completedJobs?: Map<string, CiJob[]>, observations?: PublicationObservations) {
  if (!config.outcomes.some(row => row.source === 'ci')) return null;
  const sha = facts.pull.head.sha;
  const snapshot = observations?.ci.get(sha) ?? ciSnapshot(config, { allowPreviousBase: true, sha, ...(config.delivery.freshness !== 'head-contains-base' ? { pr: String(facts.pull.number) } : {}) }, completedJobs);
  observations?.ci.set(sha, snapshot);
  return snapshot;
}
