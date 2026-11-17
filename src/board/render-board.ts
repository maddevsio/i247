import { renderSensorAlerts, type sensorAlerts } from '../sensors/sensor-alerts.js';
import { sinkingHint } from '../task/task-sinking.js';
import type { projectBoard } from './board.js';
import { throttleLines } from '../throttle/throttle-output.js';
import type { ThrottleStatus } from '../config/throttle-schema.js';
import type { evaluateTeamAdvice } from '../sensors/team-advice.js';

function teamLines(team: ReturnType<typeof evaluateTeamAdvice> | undefined, clean: (value: string) => string) {
  return team ? [`Team: productive=${team.productive ?? 'unknown'} waiting=${team.waiting ?? 'unknown'} unknown=${team.unknown ?? 'unknown'} desired=${team.desiredProductive} hard-limit=${team.hardLimit ?? 'unknown'}`,
    ...team.workers.map(worker => `${clean(worker.owner)} · ${clean(worker.role)} · #${worker.issue}: ${worker.state}`),
    ...team.advice.map(item => `${clean(item.role)}: ${clean(item.message)}`)] : [];
}

/** One physical line per task; full titles, heads and evidence remain in JSON. */
export function renderBoard(board: ReturnType<typeof projectBoard> & { throttling?: ThrottleStatus; sensorAlerts?: Awaited<ReturnType<typeof sensorAlerts>>; teamAdvice?: ReturnType<typeof evaluateTeamAdvice> }): string {
  const clean = (value: string) => value.replace(/[\r\n\t]/g, ' ');
  const rows = board.tasks.flatMap(task => [`#${task.issue} ${clean(task.title).slice(0, 65)} | priority: ${task.priority} | ${task.labels.join(',')} | ${task.owner}${task.decisionAssignees.length ? ` | decisions: ${task.decisionAssignees.map(clean).join(', ')}` : ''} | ${clean(task.phase)}${task.stage ? ` | stage: ${clean(task.stage)}` : ''}${task.startedAt ? ' (started)' : ''} | ${task.pr ? `PR#${task.pr.number}@${task.pr.head.slice(0, 8)}` : 'PR unknown'} | ${Object.entries(task.marks).map(([key, value]) => `${clean(key)}=${value}`).join(' ')} | ${clean(task.next.actor)}: ${clean(task.next.action)}`, ...(task.sinking?.line ? [task.sinking.line] : [])]);
  return [`board · ${board.project} · ${board.repository}`, ...throttleLines(board.throttling), ...renderSensorAlerts(board.sensorAlerts ?? []).split('\n').filter(Boolean), ...rows, ...teamLines(board.teamAdvice, clean), `Findings: ${board.findingState.status}${board.findingState.reason ? ` · ${clean(board.findingState.reason)}` : ''}`, ...board.findings.map(item => `${item.id} ${clean(item.title)} | ${item.class} | ${item.status} | occurrences: ${item.occurrences} | fixes: ${item.fixes.join(', ') || '—'}${item.stale ? ' | stale' : ''}`), 'Actionable:', ...(board.tasks.some(task => task.sinking?.line) ? [sinkingHint] : []), ...board.actionable.map(task => `#${task.issue} ${clean(task.actor)}: ${clean(task.action)}`)].join('\n') + '\n';
}
