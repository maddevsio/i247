import { renderSensorAlerts, type sensorAlerts } from '../sensors/sensor-alerts.js';
import { stalledHint, stalledReactionLine } from '../task/stalled.js';
import type { projectBoard } from './board.js';
import { throttleLines } from '../throttle/output.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import { teamAdviceBrief, type evaluateTeamAdvice } from '../sensors/team-advice.js';

const boardTitleLimit = 65;
const boardShaLength = 8;

/** One physical line per task; full titles, heads and evidence remain in JSON. */
export function renderBoard(board: ReturnType<typeof projectBoard> & { throttling?: ThrottleStatus; sensorAlerts?: Awaited<ReturnType<typeof sensorAlerts>>; teamAdvice?: ReturnType<typeof evaluateTeamAdvice> }): string {
  const clean = (value: string) => value.replace(/[\r\n\t]/g, ' ');
  const rows = board.tasks.flatMap(task => [`#${task.issue} ${clean(task.title).slice(0, boardTitleLimit)} | priority: ${task.priority} | ${task.labels.join(',')} | ${task.owner}${task.decisionAssignees.length ? ` | decisions: ${task.decisionAssignees.map(clean).join(', ')}` : ''} | ${clean(task.phase)}${task.stage ? ` | stage: ${clean(task.stage)}` : ''}${task.startedAt ? ' (started)' : ''} | ${task.pr ? `PR#${task.pr.number}@${task.pr.head.slice(0, boardShaLength)}` : 'PR unknown'} | ${Object.entries(task.marks).map(([key, value]) => `${clean(key)}=${value}`).join(' ')} | ${clean(task.next.actor)}: ${clean(task.next.action)}`, ...task.facts.admissionBlockers.map(item => `  ${clean(item.actor)} — ${item.state} (${item.reason}): ${clean(item.next)}`), ...(task.stalled?.line ? [task.stalled.line] : []),
    ...(task.stalled?.reaction ? [stalledReactionLine(task.stalled.reaction)] : [])]);
  const conflicts = (board.routingConflicts ?? []).map(row => `#${row.issue} conflicting routing owners: ${row.owners.join(', ')}. Verify release before changing routing labels.`);
  return [`board · ${board.project} · ${board.repository}`, ...throttleLines(board.throttling), ...renderSensorAlerts(board.sensorAlerts ?? []).split('\n').filter(Boolean), ...rows, ...conflicts, ...teamAdviceBrief(board.teamAdvice).split('\n').filter(Boolean), `Findings: ${board.findingState.status}${board.findingState.reason ? ` · ${clean(board.findingState.reason)}` : ''}`, ...board.findings.map(item => `${item.id} ${clean(item.title)} | ${item.class} | ${item.status} | occurrences: ${item.occurrences} | fixes: ${item.fixes.join(', ') || '—'}${item.stale ? ' | stale' : ''}`), 'Actionable:', ...(board.tasks.some(task => task.stalled?.advice) ? [stalledHint] : []), ...board.actionable.map(task => `#${task.issue} ${clean(task.actor)}: ${clean(task.action)}`)].join('\n') + '\n';
}
