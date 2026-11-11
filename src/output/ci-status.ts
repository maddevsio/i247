import type { ciActionableBrief } from '../ci-brief.js';
import type { ciSnapshot, ciNext } from '../ci.js';
import { text } from './text.js';
export function renderCi(status: ReturnType<typeof ciSnapshot> & { brief: ReturnType<typeof ciActionableBrief>; next: ReturnType<typeof ciNext> }): string {
  const { next, run, attempt, identity, failed_stage, diagnostic, links, stages } = status.brief;
  const queued = status.status === 'pending' && status.run?.status === 'queued'
    ? `queued ${Math.max(0, Math.floor((Date.parse(status.observed_at) - Date.parse(status.run.created_at)) / 1000))}s` : null;
  return text(`CI ${status.status} · ${status.candidate_sha}`, { state: status.next.state, queue: queued, run, attempt, identity, failed_stage, diagnostic, links, stages, cancel: status.next.cancel, command: status.next.command }, next);
}
