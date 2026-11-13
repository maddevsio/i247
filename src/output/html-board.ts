import type { projectBoard } from '../board/board.js';
import { escapeHtml, htmlBars, htmlFacts, htmlTable } from './html.js';

type Board = ReturnType<typeof projectBoard>;
type Task = Board['tasks'][number];

function stage(task: Task): string {
  if (task.labels.includes('waiting') || !task.dependencies.complete || task.dependencies.items.some(item => !item.satisfied)) return 'Blocked / waiting';
  if (task.readiness?.stateLabel?.state === 'ready-to-deliver') return 'Ready to deliver';
  if (task.pr && /independent review|independent acceptance/.test(task.next.action)) return 'Review / acceptance';
  if (task.startedAt) return 'In progress';
  if (task.labels.includes('ready')) return 'Ready';
  return 'Unavailable';
}

export function boardHtml(board: Board): string {
  const stages = ['Ready', 'In progress', 'Review / acceptance', 'Ready to deliver', 'Blocked / waiting', 'Unavailable'];
  const priorities = [...new Set(board.tasks.map(task => task.priority))];
  const bars = (labels: string[], classify: (task: Task) => string) => htmlBars(labels.map(label => {
    const count = board.tasks.filter(task => classify(task) === label).length;
    return { label, value: board.tasks.length ? count / board.tasks.length * 100 : 0, detail: `${count} tasks` };
  }));
  return `<section><h2>Tasks by stage</h2>${bars(stages, stage)}<h2>Tasks by priority</h2>${bars(priorities, task => task.priority)}${htmlTable(['Task', 'Stage / priority', 'PR state / next action'], board.tasks.map(task => [`#${task.issue} ${task.title}`, `${stage(task)} · ${task.priority}`, `${task.pr ? `#${task.pr.number} @ ${task.pr.head} · ${task.readiness?.readiness ?? 'unavailable'}` : 'PR unavailable'} · ${task.next.action}`]))}</section>`;
}

export function findingsHtml(board: Board): string {
  return `<section><h2>Open findings</h2>${board.findings.map(finding => `<h2>#${finding.number} ${escapeHtml(finding.title)}</h2>${htmlFacts(finding.rows)}`).join('')}</section>`;
}
