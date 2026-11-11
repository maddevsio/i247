import type { prStatus } from '../pr-status.js';
import { text } from './text.js';
export function renderPr(status: ReturnType<typeof prStatus>): string {
  return text(`PR #${status.pr} ${status.readiness.replace('⏳', '❔')}`, {
    head: status.head, cycle: status.cycle, owner: status.owner, disposition: status.disposition,
    criteria: status.rows.map(r => ({ id: r.id, status: r.status, owner: r.owner, next: r.next })),
    publication: status.publication,
  }, status.next);
}
