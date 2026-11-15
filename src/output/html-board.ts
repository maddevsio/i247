import type { projectBoard } from '../board/board.js';
import { htmlTable, htmlSha, htmlBars, escapeHtml } from './html.js';

type Board = ReturnType<typeof projectBoard>;
type Task = Board['tasks'][number];

function stage(task: Task): string {
  if (task.labels.includes('waiting') || !task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied)) return 'Blocked / waiting';
  if (task.stage) return task.stage;
  if (task.readiness?.stateLabel?.state === 'ready-to-deliver') return 'Ready to deliver';
  if (task.pr && /independent review|independent acceptance/.test(task.next.action)) return 'Review / acceptance';
  if (task.startedAt) return 'In progress';
  if (task.labels.includes('ready')) return 'Ready';
  return 'Unavailable';
}

export function boardHtml(board: Board, summary = false): string {
  const stages = [...(board.workflowStages ?? []), 'In progress', 'Ready', 'Review / acceptance', 'Ready to deliver', 'Blocked / waiting', 'Unavailable'];
  if (summary) return `<p>${board.tasks.length} tasks · ${board.findings.length} findings</p>` + htmlBars(stages.map(label => {
    const count = board.tasks.filter(task => stage(task) === label).length;
    return { label, value: board.tasks.length ? count / board.tasks.length * 100 : 0, detail: `${count} tasks` };
  }));
  return stages.map(label => {
    const tasks = board.tasks.filter(task => stage(task) === label);
    return `<section><h2>${escapeHtml(label)} · ${tasks.length} tasks</h2>${htmlTable(['Task', 'Priority', 'PR', 'Revision', 'Next action'], tasks.map(task => [
      `#${task.issue} ${task.title}`, task.priority, task.pr ? `#${task.pr.number}` : 'no PR yet',
      htmlSha(task.pr?.head, board.repository), task.next.action,
    ]))}</section>`;
  }).join('');
}

export function findingsHtml(board: { findings: { number: number; title?: string; rows: { state?: string }[] }[] }): string {
  const states = ['open', 'fixing', 'verifying', 'closed'];
  return `<section><h2>Findings · ${board.findings.length}</h2>${htmlTable(['Finding', ...states], board.findings.map(finding => [
    `#${finding.number} ${finding.title ?? ''}`, ...states.map(state => finding.rows.filter(row => row.state === state).length),
  ]))}${board.findings.length ? '' : '<p>No findings recorded.</p>'}</section>`;
}
