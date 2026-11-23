import { ciSnapshot } from '../ci/ci.js';
import type { CiConfig, CiJob } from '../ci/ci-evidence.js';

/** Use the same current merge identity and run selection as task status and delivery. */
export function boardMergeObservations(settings: CiConfig, pulls: { number: number; head: { sha: string } }[], project: string) {
  const completedJobs = new Map<string, CiJob[]>();
  return pulls.map(pull => [`${pull.head.sha}:${pull.number}`, { ...ciSnapshot(settings, { sha: pull.head.sha, pr: String(pull.number) }, completedJobs), project }] as const);
}
