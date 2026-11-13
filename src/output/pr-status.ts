import type { BodyState } from '../github/github-body.js';
import { aliasText } from './agent-identity.js';
import type { prStatus } from '../pr/pr-status.js';
import { text } from './text.js';
import { verdictText } from './status-summary.js';
export function renderPr(status: ReturnType<typeof prStatus>, metadata: BodyState | null): string {
  const sanitize = aliasText(metadata ? Number(metadata.issue.split('/').at(-1)) : 0, metadata ? [...metadata.assignmentHistory?.map(entry => entry.assignment) ?? [], ...metadata.decisionAssignments, ...(metadata.assignment ? [metadata.assignment] : [])] : []);
  status = JSON.parse(JSON.stringify(status, (_key, value: unknown) => typeof value === 'string' ? sanitize(value) : value));
  const labels: Record<string, string> = { 'TASK-RESULT': 'result', 'TASK-CHECK': 'CI', 'TASK-REVIEW': 'review', 'TASK-ACCEPTANCE': 'acceptance' };
  const summary = status.rows.map(r => `${labels[r.id] ?? r.id} ${verdictText(r.verdict)}${r === status.rows[0] ? ' ' + status.head.slice(0, 7) : ''}`).join(' · ');
  return text(`PR #${status.pr} ${status.readiness.replace('⏳', '❔')}`, {
    summary: summary, cycle: status.cycle, owner: status.owner, disposition: status.disposition,
    criteria: status.rows.filter(r => r.verdict !== 'passed').map(r => ({ [r.id]: r.status, owner: r.owner, next: r.next })),
    publication: status.publication, stateLabel: status.stateLabel,
  }, status.stateLabel?.drift ? status.stateLabel.fix : status.next);
}
