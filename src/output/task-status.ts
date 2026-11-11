import { aliasText } from './agent-identity.js';
import type { projectTaskStatus } from '../task-status.js';
import { taskBrief } from '../task-brief.js';
import { text } from './text.js';
export function renderTask(status: ReturnType<typeof projectTaskStatus>, context: { project: string; config: string; environmentId?: string }): string {
  const threadId = status.threadId;
  const identities: Parameters<typeof aliasText>[1] = [...status.assignmentHistory.map(entry => entry.assignment), ...status.decisionAssignments, ...(status.assignment ? [status.assignment] : [])];
  if (status.ownerRole && status.cycle) identities.push({ role: status.ownerRole, workCycle: status.cycle, owner: status.owner, sessionId: status.threadId ?? '' });
  const sanitize = aliasText(status.issue, identities);
  status = JSON.parse(JSON.stringify(status, (_key, value: unknown) => typeof value === 'string' ? sanitize(value) : value));
  const brief = taskBrief(status, context);
  const rendered = text(`#${status.issue} ${status.nativeState} · owner ${status.owner}`, {
    cycle: status.cycle, version: status.bodyVersion, phase: status.phase, reason: status.reason,
    revision: brief.revision, wait: status.execution?.wait, trigger: status.trigger,
    decisions: status.decisions.map(d => ({ scope: d.scope, purpose: d.purpose, verdict: d.decision?.verdict ?? 'unknown', reason: d.decision?.reason })),
    advisory: Object.entries(status.advisory).map(([kind, a]) => `${kind}: ${a.state} (${a.reason})`), publication: status.publication,
  }, brief.next);
  return context.environmentId && threadId ? rendered.replace('\nnext:', `\nthread: t3-thread://v2/${context.environmentId}/${encodeURIComponent(threadId)}\nnext:`) : rendered;
}
