import { abbreviateCommitSha } from '../model/git-identity.js';
import type { BodyState } from '../publication/github-body.js';
import { aliasText } from '../bootstrap/render-agent-identity.js';
import type { prStatus } from './pr-status.js';
import { text } from '../output/text.js';
import { verdictText } from '../output/status-summary.js';
export function renderPr(status: ReturnType<typeof prStatus>, metadata: BodyState | null): string {
  const sanitize = aliasText(metadata ? [...metadata.assignmentHistory?.map(entry => entry.assignment) ?? [], ...metadata.decisionAssignments, ...(metadata.assignment ? [metadata.assignment] : [])] : []);
  status = JSON.parse(JSON.stringify(status, (_key, value: unknown) => typeof value === 'string' ? sanitize(value) : value)) as typeof status;
  const labels: Record<string, string> = { 'TASK-IMPL': 'result', 'TASK-CHECK': 'CI', 'TASK-REVIEW': 'review', 'TASK-ACCEPTANCE': 'acceptance' };
  const summary = status.rows.map(r => `${labels[r.id] ?? r.id} ${verdictText(r.verdict)}${r === status.rows[0] ? ' ' + abbreviateCommitSha(status.head) : ''}`).join(' · ');
  const refusal = status.publicationRefusal;
  return text(`PR #${status.pr} ${status.readiness.replace('⏳', '❔')}`, {
    summary: summary, cycle: status.cycle, owner: status.owner, disposition: status.disposition,
    criteria: status.rows.filter(r => r.verdict !== 'passed').map(r => ({ [r.id]: r.status, owner: r.owner, next: r.next })),
    publication: status.publication, stateLabel: status.stateLabel,
  }, !refusal && status.stateLabel?.drift ? status.stateLabel.fix : status.next, refusal ? [`publication refusal: ${refusal}`] : []);
}
