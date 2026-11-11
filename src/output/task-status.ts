import type { ciSnapshot } from '../ci.js';
import { aliasText } from './agent-identity.js';
import type { projectTaskStatus } from '../task-status.js';
import { taskBrief } from '../task-brief.js';
import { text } from './text.js';
import { verdictText } from './status-summary.js';
export function renderTask(status: ReturnType<typeof projectTaskStatus>, context: { project: string; config: string; environmentId?: string }, ci?: ReturnType<typeof ciSnapshot> | null): string {
  const threadId = status.threadId;
  const identities: Parameters<typeof aliasText>[1] = [...status.assignmentHistory.map(entry => entry.assignment), ...status.decisionAssignments, ...(status.assignment ? [status.assignment] : [])];
  if (status.ownerRole && status.cycle) identities.push({ role: status.ownerRole, workCycle: status.cycle, owner: status.owner, sessionId: status.threadId ?? '' });
  const sanitize = aliasText(status.issue, identities);
  status = JSON.parse(JSON.stringify(status, (_key, value: unknown) => typeof value === 'string' ? sanitize(value) : value));
  const brief = taskBrief(status, context);
  const summary = [`result ❔ ${brief.revision ? 'reported ' + brief.revision.slice(0, 7) : 'missing'}`, `CI ${ci ? ({ success: '✅', failure: '❌', pending: '⏳', cancelled: '❌ cancelled', 'no-run': '❔ no run', stale: '❔ stale', unavailable: '❔ unavailable' })[ci.status] : '❔ unobserved'}`,
    ...status.decisions.map(d => `${d.purpose} ${verdictText(d.decision?.verdict ?? 'unknown')}${d.carriedFrom ? ` (carried from ${d.carriedFrom.slice(0, 7)})` : ''}`)].join(' · ');
  if (status.phase === '⏳ pending — assigned; execution unverified' && status.execution?.startedAt) {
    status.phase = `⏳ in progress — started ${status.execution.startedAt}`;
    status.reason = `Current owner/cycle start recorded at ${status.execution.startedAt}.`;
    status.next = status.execution.next ?? status.next;
    status.trigger = 'Owner publishes task-result for this assignment/cycle';
  }
  const rendered = text(`#${status.issue} ${status.nativeState} · owner ${status.owner}`, {
    commands: status.commands.map(command => command.summary),
    summary, depends: status.dependencies.complete ? status.dependencies.items.map(item => `#${item.number} ${item.satisfied ? '✅' : '❌'} ${item.state}`).join(' · ') || '—' : 'unknown', cycle: status.cycle, version: status.bodyVersion, phase: status.phase, reason: status.reason,
    wait: status.execution?.wait, trigger: status.trigger,
    recheck: status.decisions.flatMap(d => d.recheck ? [`${d.purpose}: ${d.recheck}`] : []),
    decisions: status.decisions.filter(d => d.decision).map(d => `${d.scope} ${d.decision!.reason}`),
    advisory: Object.entries(status.advisory).filter(([, a]) => a.state !== 'unknown').map(([kind, a]) => `${kind}: ${a.state} (${a.reason})`), publication: status.publication,
  }, status.next);
  return context.environmentId && threadId ? rendered.replace('\nnext:', `\nthread: t3-thread://v2/${context.environmentId}/${encodeURIComponent(threadId)}\nnext:`) : rendered;
}
