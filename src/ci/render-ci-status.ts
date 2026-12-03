import { millisecondsPerSecond } from '../model/time-units.js';
import type { ciOccupancyReport } from './ci-occupancy.js';
import type { ciActionableBrief } from './ci-brief.js';
import type { ciSnapshot, ciNext } from './ci.js';
import { text } from '../output/text.js';
export function renderCi(status: ReturnType<typeof ciSnapshot> & { ci_occupancy?: ReturnType<typeof ciOccupancyReport>; brief: ReturnType<typeof ciActionableBrief>; next: ReturnType<typeof ciNext> }): string {
  const { next, run, attempt, identity, failed_stage, diagnostic, links, stages } = status.brief;
  const queued = status.status === 'pending' && status.run?.status === 'queued'
    ? `queued ${Math.max(0, Math.floor((Date.parse(status.observed_at) - Date.parse(status.run.created_at)) / millisecondsPerSecond))}s` : null;
  return text(`CI ${status.status} · ${status.candidate_sha} · attempt ${attempt}`, { ci_occupancy: status.ci_occupancy, strategy: status.strategy, tested_sha: status.tested_sha, base_sha: status.base_sha, queue: queued, run, attempt, identity, failed_stage, links, stages, command: status.next.command }, next, [`diagnostic: ${diagnostic}`]);
}
