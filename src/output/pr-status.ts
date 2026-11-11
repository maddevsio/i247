import type { BodyState } from '../github-body.js';
import { aliasText } from './agent-identity.js';
import type { prStatus } from '../pr-status.js';
import { text } from './text.js';
export function renderPr(status: ReturnType<typeof prStatus>, metadata: BodyState | null): string {
  const sanitize = aliasText(metadata ? Number(metadata.issue.split('/').at(-1)) : 0, metadata ? [...metadata.assignmentHistory?.map(entry => entry.assignment) ?? [], ...metadata.decisionAssignments, ...(metadata.assignment ? [metadata.assignment] : [])] : []);
  status = JSON.parse(JSON.stringify(status, (_key, value: unknown) => typeof value === 'string' ? sanitize(value) : value));
  return text(`PR #${status.pr} ${status.readiness.replace('⏳', '❔')}`, {
    head: status.head, cycle: status.cycle, owner: status.owner, disposition: status.disposition,
    criteria: status.rows.map(r => ({ id: r.id, status: r.status, owner: r.owner, next: r.next })),
    publication: status.publication,
  }, status.next);
}
