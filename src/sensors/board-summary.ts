import { z } from 'zod';
import { boardStageCounts, projectBoard } from '../board/board.js';
import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';
import { stalledReactionLine } from '../task/task-stalled.js';

const schema = z.object({
  tasks: z.number(), actionable: z.number(), openPrs: z.number(),
  stages: z.record(z.string(), z.number()), ready: z.number(), waiting: z.number(), backlog: z.number(),
  snapshot: z.unknown().optional(),
});
type BoardSummary = z.infer<typeof schema> & { snapshot?: ReturnType<typeof projectBoard> };

/** Aggregate the existing bulk board snapshot; never poll tasks or PRs again. */
export const boardSensor = {
  schema,
  read: (config: FactoryConfig, project: string): BoardSummary => {
    const board = projectBoard(config, project);
    const policy = config.policy;
    const stages = boardStageCounts(board.tasks, board.workflowStages ?? ['implementation', 'ci', 'review', 'delivery']);
    const labeled = (label: string) => board.tasks.filter(task => task.labels.some(name => taskLabelEqual(name, label))).length;
    return { tasks: board.tasks.length, actionable: board.actionable.length, openPrs: board.openPrs, stages,
      ready: labeled(policy.taskReadyLabel), waiting: labeled(policy.taskWaitingLabel), backlog: labeled(policy.taskBacklogLabel),
      snapshot: board };
  },
};

export function boardStalledRows(data: z.infer<typeof schema>) {
  const board = data.snapshot as ReturnType<typeof projectBoard> | undefined;
  return Array.isArray(board?.tasks) ? board.tasks.filter(task => task.stalled?.line || task.stalled?.reaction) : [];
}

function stalledBrief(data: z.infer<typeof schema>) {
  return boardStalledRows(data).flatMap(task => [
    ...(task.stalled?.line ? [`#${task.issue}: ${task.stalled.line}`] : []),
    ...(task.stalled?.reaction ? [`#${task.issue}: ${stalledReactionLine(task.stalled.reaction)}`] : []),
  ]).join('\n');
}

/** Clock ages stay in delivery; selected action and actual reaction changes drive the existing comparison. */
export function boardComparison(data: z.infer<typeof schema>) {
  const { tasks, actionable, openPrs, stages, ready, waiting, backlog } = data;
  const stalled = boardStalledRows(data).map(task => ({ issue: task.issue, active: Boolean(task.stalled!.line),
    ownReturns: task.stalled!.ownReturns, externalReturns: task.stalled!.externalReturns, advice: task.stalled!.advice,
    dependencies: task.dependencies, ageBaseline: task.stalled!.ageBaseline, since: task.stalled!.since, reaction: task.stalled!.reaction }));
  return { tasks, actionable, openPrs, stages, ready, waiting, backlog, stalled };
}

function stageNames(language: string, human: boolean): Record<string, string> {
  if (human) return language.startsWith('ru')
    ? { implementation: 'Разработка', ci: 'CI', review: 'Ревью', delivery: 'Доставка', done: 'Завершено' }
    : { implementation: 'Implementation', ci: 'CI', review: 'Review', delivery: 'Delivery', done: 'Done' };
  return language.startsWith('ru') ? { implementation: 'разработка', ci: 'CI', review: 'ревью', delivery: 'поставка' } : {};
}

export function boardBrief(data: z.infer<typeof schema>, language = 'en') {
  const ru = language.startsWith('ru');
  const names = stageNames(language, false);
  const stages = Object.entries(data.stages).map(([stage, count]) => `${names[stage] ?? stage}=${count}`).join(' ');
  const advice = stalledBrief(data);
  return `${ru ? 'Открытые задачи' : 'open tasks'}=${data.tasks}; ${stages}\n${ru ? 'Готовы' : 'ready'}=${data.ready}; ${ru ? 'ожидают' : 'waiting'}=${data.waiting}; ${ru ? 'бэклог' : 'backlog'}=${data.backlog}; ${ru ? 'открытые PR' : 'open PRs'}=${data.openPrs}${advice ? `\n${advice}` : ''}`;
}

type HumanTask = ReturnType<typeof projectBoard>['tasks'][number];

function taskAge(task: HumanTask, now: number | undefined) {
  const elapsed = task.startedAt && now !== undefined ? now - Date.parse(task.startedAt) : NaN;
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

function elapsedWork(age: number, language: string) {
  const hours = Math.floor(age / 3600000);
  const minutes = Math.floor(age / 60000) % 60;
  return language.startsWith('ru') ? `${hours} ч ${minutes} мин` : `${hours}h ${minutes}m`;
}

function normLines(tasks: HumanTask[], language: string, now: number | undefined) {
  const ru = language.startsWith('ru');
  const rows = tasks.map(task => ({ task, age: taskAge(task, now) }));
  const over = rows.filter(row => row.age !== null && row.age > 3600000);
  const unknown = rows.filter(row => row.age === null).length;
  const within = rows.length - over.length - unknown;
  const status = over.length ? `${ru ? '⚠ Дольше нормы' : '⚠ Over norm'}: ${over.length} ${ru ? 'из' : 'of'} ${rows.length}`
    : `${ru ? 'В пределах нормы' : 'Within norm'}: ${within} ${ru ? 'из' : 'of'} ${rows.length}`;
  const names = stageNames(language, true);
  return [status, ...over.map(({ task, age }) => ru
    ? `#${task.issue} · шаг: ${names[task.stage!] ?? task.stage} · в работе ${elapsedWork(age!, language)} при норме 1 ч`
    : `#${task.issue} · step: ${names[task.stage!] ?? task.stage} · working ${elapsedWork(age!, language)} against 1h norm`),
  ...(unknown ? [`${ru ? 'Возраст неизвестен' : 'Age unknown'}: ${unknown} ${ru ? 'из' : 'of'} ${rows.length}`] : [])];
}

/** Unique owning board rows, including CI/review/delivery; triage never resets original work age. */
export function boardHumanBrief(data: z.infer<typeof schema>, language = 'en', now?: number) {
  const ru = language.startsWith('ru');
  const board = data.snapshot as ReturnType<typeof projectBoard> | undefined;
  const tasks = Array.isArray(board?.tasks) ? [...new Map(board.tasks.map(task => [task.issue, task])).values()] : null;
  if (tasks === null) return ru ? 'Задачи\nГотовы к работе: неизвестно · В работе: неизвестно · Бэклог: неизвестно\nНорма: нет полных данных'
    : 'Tasks\nReady: unknown · In progress: unknown · Backlog: unknown\nNorm: incomplete data';
  const active = tasks.filter(task => Boolean(task.stage));
  const ready = tasks.filter(task => !task.stage && task.facts.advisory.admission.state === 'yes').length;
  const backlog = tasks.length - active.length - ready;
  return [ru ? 'Задачи' : 'Tasks', ru ? `Готовы к работе: ${ready} · В работе: ${active.length} · Бэклог: ${backlog}`
    : `Ready: ${ready} · In progress: ${active.length} · Backlog: ${backlog}`,
  ...normLines(active, language, now)].join('\n');
}
