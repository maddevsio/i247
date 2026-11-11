import type { ciActionableBrief } from '../ci-brief.js';
import type { ciSnapshot, ciNext } from '../ci.js';
import { text } from './text.js';
export function renderCi(status: ReturnType<typeof ciSnapshot> & { brief: ReturnType<typeof ciActionableBrief>; next: ReturnType<typeof ciNext> }): string {
  const { next, run, attempt, identity, failed_stage, diagnostic, links, stages } = status.brief;
  return text(`CI ${status.status} · ${status.candidate_sha}`, { run, attempt, identity, failed_stage, diagnostic, links, stages, command: status.next.command }, next);
}
