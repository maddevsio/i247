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

function stalledRows(data: z.infer<typeof schema>) {
  const board = data.snapshot as ReturnType<typeof projectBoard> | undefined;
  return Array.isArray(board?.tasks) ? board.tasks.filter(task => task.stalled?.line || task.stalled?.reaction) : [];
}

function stalledBrief(data: z.infer<typeof schema>) {
  return stalledRows(data).flatMap(task => [
    ...(task.stalled?.line ? [`#${task.issue}: ${task.stalled.line}`] : []),
    ...(task.stalled?.reaction ? [`#${task.issue}: ${stalledReactionLine(task.stalled.reaction)}`] : []),
  ]).join('\n');
}

/** Clock ages stay in delivery; selected action and actual reaction changes drive the existing comparison. */
export function boardComparison(data: z.infer<typeof schema>) {
  const { tasks, actionable, openPrs, stages, ready, waiting, backlog } = data;
  const stalled = stalledRows(data).map(task => ({ issue: task.issue, active: Boolean(task.stalled!.line),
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

/** Owner-facing block: short localized lines with colons, never equals signs. */
export function boardHumanBrief(data: z.infer<typeof schema>, language = 'en') {
  const ru = language.startsWith('ru');
  const names = stageNames(language, true);
  const stages = Object.entries(data.stages).map(([stage, count]) => `${names[stage] ?? stage}: ${count}`);
  // The four pipeline stages keep the accepted two-column rows; extra terminal stages keep their own rows.
  const pipeline = stages.slice(0, 4);
  const half = Math.ceil(pipeline.length / 2);
  const pairs = pipeline.slice(half).map((right, index) => `${pipeline[index]} · ${right}`);
  if (pipeline.length % 2 === 1) pairs.push(pipeline[half - 1]);
  const tail = stages.slice(4);
  const tailPairs = Array.from({ length: Math.ceil(tail.length / 2) },
    (_, index) => tail.slice(index * 2, index * 2 + 2).join(' · '));
  const advice = stalledBrief(data);
  return [
    `${ru ? 'Задачи' : 'Board'} · ${ru ? 'открыто' : 'open'} ${data.tasks}`,
    ...pairs,
    ...tailPairs,
    `${ru ? 'Готовы' : 'Ready'}: ${data.ready} · ${ru ? 'Ожидают' : 'Waiting'}: ${data.waiting}`,
    `${ru ? 'Бэклог' : 'Backlog'}: ${data.backlog} · ${ru ? 'Открытые PR' : 'Open PRs'}: ${data.openPrs}`,
    ru ? 'Этапы: только начатая работа · Готовы/Ожидают/Бэклог могут пересекаться'
      : 'Stage counts: started work only · Ready/Waiting/Backlog may overlap',
  ].join('\n') + (advice ? `\n${advice}` : '');
}
