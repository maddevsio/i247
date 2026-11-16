import { z } from 'zod';
import { projectBoard } from '../board/board.js';
import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';

const schema = z.object({
  tasks: z.number(), actionable: z.number(), openPrs: z.number(),
  stages: z.record(z.string(), z.number()), ready: z.number(), waiting: z.number(), backlog: z.number(),
});

/** Aggregate the existing bulk board snapshot; never poll tasks or PRs again. */
export const boardSensor = {
  schema,
  read: (config: FactoryConfig, project: string) => {
    const board = projectBoard(config, project);
    const policy = config.projects[project].policy;
    const stages = Object.fromEntries((board.workflowStages ?? ['implementation', 'ci', 'review', 'delivery'])
      .map(stage => [stage, board.tasks.filter(task => task.stage === stage).length]));
    const labeled = (label: string) => board.tasks.filter(task => task.labels.some(name => taskLabelEqual(name, label))).length;
    return { tasks: board.tasks.length, actionable: board.actionable.length, openPrs: board.openPrs, stages,
      ready: labeled(policy.taskReadyLabel), waiting: labeled(policy.taskWaitingLabel), backlog: labeled(policy.taskBacklogLabel) };
  },
};

export function boardBrief(data: z.infer<typeof schema>, language = 'en') {
  const ru = language.startsWith('ru');
  const names: Record<string, string> = ru ? { implementation: 'разработка', ci: 'CI', review: 'ревью', delivery: 'поставка' } : {};
  const stages = Object.entries(data.stages).map(([stage, count]) => `${names[stage] ?? stage}=${count}`).join(' ');
  return `${ru ? 'Открытые задачи' : 'open tasks'}=${data.tasks}; ${stages}\n${ru ? 'Готовы' : 'ready'}=${data.ready}; ${ru ? 'ожидают' : 'waiting'}=${data.waiting}; ${ru ? 'бэклог' : 'backlog'}=${data.backlog}; ${ru ? 'открытые PR' : 'open PRs'}=${data.openPrs}`;
}

/** Owner-facing block: short localized lines with colons, never equals signs. */
export function boardHumanBrief(data: z.infer<typeof schema>, language = 'en') {
  const ru = language.startsWith('ru');
  const names: Record<string, string> = ru
    ? { implementation: 'Разработка', ci: 'CI', review: 'Ревью', delivery: 'Доставка', done: 'Завершено' }
    : { implementation: 'Implementation', ci: 'CI', review: 'Review', delivery: 'Delivery', done: 'Done' };
  const stages = Object.entries(data.stages).map(([stage, count]) => `${names[stage] ?? stage}: ${count}`);
  // The four pipeline stages keep the accepted two-column rows; extra terminal stages keep their own rows.
  const pipeline = stages.slice(0, 4);
  const half = Math.ceil(pipeline.length / 2);
  const pairs = pipeline.slice(half).map((right, index) => `${pipeline[index]} · ${right}`);
  if (pipeline.length % 2 === 1) pairs.push(pipeline[half - 1]);
  const tail = stages.slice(4);
  const tailPairs = Array.from({ length: Math.ceil(tail.length / 2) },
    (_, index) => tail.slice(index * 2, index * 2 + 2).join(' · '));
  return [
    `${ru ? 'Задачи' : 'Board'} · ${ru ? 'открыто' : 'open'} ${data.tasks}`,
    ...pairs,
    ...tailPairs,
    `${ru ? 'Готовы' : 'Ready'}: ${data.ready} · ${ru ? 'Ожидают' : 'Waiting'}: ${data.waiting}`,
    `${ru ? 'Бэклог' : 'Backlog'}: ${data.backlog} · ${ru ? 'Открытые PR' : 'Open PRs'}: ${data.openPrs}`,
    ru ? 'Этапы: только начатая работа · Готовы/Ожидают/Бэклог могут пересекаться'
      : 'Stage counts: started work only · Ready/Waiting/Backlog may overlap',
  ].join('\n');
}
