import { boardStageCounts, type projectBoard } from './board.js';
import { htmlTable, htmlSha, htmlBars, escapeHtml } from '../output/html.js';

type Board = ReturnType<typeof projectBoard>;
export function boardHtml(board: Board, summary = false): string {
  const stages = board.workflowStages ?? [];
  const counts = boardStageCounts(board.tasks, stages);
  if (summary) return `<p>${board.tasks.length} tasks · ${board.findings.length} findings</p>` + htmlBars(stages.map(label => {
    const count = counts[label];
    return { label, value: board.tasks.length ? count / board.tasks.length * 100 : 0, detail: `${count} tasks` };
  }));
  if (!stages.length) return taskTable(board, board.tasks);
  const unstaged = board.tasks.filter(task => !task.stage);
  const queue = unstaged.length ? `<section><h2>Unstaged queue · ${unstaged.length} tasks</h2>${taskTable(board, unstaged)}</section>` : '';
  return stages.map(label => {
    const tasks = board.tasks.filter(task => task.stage === label);
    return `<section><h2>${escapeHtml(label)} · ${counts[label]} tasks</h2>${taskTable(board, tasks)}</section>`;
  }).join('') + queue;
}

function taskTable(board: Board, tasks: Board['tasks']) {
  return htmlTable(['Task', 'Priority', 'PR', 'Revision', 'Next action'], tasks.map(task => [
    `#${task.issue} ${task.title}`, task.priority, task.pr ? `#${task.pr.number}` : 'no PR yet',
    htmlSha(task.pr?.head, board.repository), task.next.action,
  ]));
}

export function findingsHtml(board: { findings: { number: number; title?: string; rows: { state?: string }[] }[] }): string {
  const states = ['open', 'fixing', 'verifying', 'closed'];
  return `<section><h2>Findings · ${board.findings.length}</h2>${htmlTable(['Finding', ...states], board.findings.map(finding => [
    `#${finding.number} ${finding.title ?? ''}`, ...states.map(state => finding.rows.filter(row => row.state === state).length),
  ]))}${board.findings.length ? '' : '<p>No findings recorded.</p>'}</section>`;
}
