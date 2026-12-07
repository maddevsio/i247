import { z } from 'zod';
import { boardStageCounts, projectBoard } from '../board/board.js';
import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';
import { localeMessages } from '../locales/locale-catalog.js';
import { stalledReactionLine } from '../task/stalled.js';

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

export function boardBrief(data: z.infer<typeof schema>, language = 'en') {
  const copy = localeMessages(language).board.compact;
  const stages = Object.entries(data.stages).map(([stage, count]) => `${copy.stages[stage] ?? stage}=${count}`).join(' ');
  const advice = stalledBrief(data);
  return `${copy.heading(data.tasks)}; ${stages}\n${copy.counts(data.ready, data.waiting, data.backlog, data.openPrs)}${advice ? `\n${advice}` : ''}`;
}
