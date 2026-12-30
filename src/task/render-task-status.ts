import { taskDestinationLink } from '../ade/guidance.js';
import { decisionAssignees } from './decision-assignees.js';
import type { ciSnapshot } from '../ci/ci.js';
import { taskBrief } from './brief.js';
import { taskSummary } from './candidate.js';
import { aliasText } from '../bootstrap/render-agent-identity.js';
import type { projectTaskStatus } from './status.js';
import { text } from '../output/text.js';
import { stalledReactionLine } from './stalled.js';

function stalledFields(stalled: ReturnType<typeof projectTaskStatus>['stalled']) {
  return {
    ...(stalled?.line ? { stalled: stalled.line } : {}),
    ...(stalled?.reaction ? { stalled_reaction: stalledReactionLine(stalled.reaction) } : {}),
  };
}

export function renderTask(status: Parameters<typeof taskSummary>[0] & { stage?: string; adrs?: { id: string; title: string }[]; nextCommand?: string | null }, context: { project: string; config: string; environmentId?: string }, ci?: ReturnType<typeof ciSnapshot> | null): string {
  const { thread, threadId, nextCommand } = status;
  const assignees = decisionAssignees(status);
  const identities: Parameters<typeof aliasText>[0] = [...status.assignmentHistory.map(entry => entry.assignment), ...status.decisionAssignments, ...(status.assignment ? [status.assignment] : [])];
  if (status.ownerRole && status.cycle) identities.push({ role: status.ownerRole, workCycle: status.cycle, owner: status.owner, sessionId: status.threadId ?? '' });
  const sanitize = aliasText(identities);
  status = JSON.parse(JSON.stringify(status, (_key, value: unknown) => typeof value === 'string' ? sanitize(value) : value)) as typeof status;
  const summary = taskSummary(status, ci);
  if (status.phase === '⏳ pending — assigned; execution unverified' && status.execution?.startedAt) {
    status.phase = `⏳ in progress — started ${status.execution.startedAt}`;
    status.reason = `Current owner/cycle start recorded at ${status.execution.startedAt}.`;
    status.next = status.execution.next ?? status.next;
    status.trigger = 'Owner publishes task-impl for this assignment/cycle';
  }
  const brief = taskBrief(status, context);
  const rendered = text(`#${status.issue} ${status.nativeState} · owner ${status.owner}`, {
    adrs: status.adrs?.map(adr => `${adr.id} — ${adr.title}`),
    commands: status.commands.map(command => command.summary),
    ...stalledFields(status.stalled),
    decision_assignees: assignees,
    stage: status.stage, summary, depends: status.dependencies.items.map(item => `#${item.number} ${item.satisfied ? '✅' : '❌'} ${item.state}`).join(' · ') || '—', cycle: brief.cycle, version: brief.version, phase: brief.phase, reason: brief.reason,
    wait: brief.wait, trigger: brief.trigger,
    recheck: status.decisions.flatMap(d => d.recheck ? [`${d.purpose}: ${d.recheck}`] : []),
    decisions: status.decisions.filter(d => d.decision).map(d => `${d.scope} ${d.decision!.reason}`),
    admission_blockers: status.admissionBlockers?.map(item => `${item.actor} — ${item.state} (${item.reason}): ${item.next}`),
    advisory: Object.entries(status.advisory).filter(([, a]) => a.state !== 'unknown').map(([kind, a]) => `${kind}: ${a.state} (${a.reason})`), publication: status.publication,
  }, brief.next, nextCommand ? [`placement command: ${nextCommand}`] : []);
  const link = taskDestinationLink(thread, context.environmentId, threadId ?? undefined);
  return link ? rendered.replace('\nnext:', `\nthread: ${link}\nnext:`) : rendered;
}
