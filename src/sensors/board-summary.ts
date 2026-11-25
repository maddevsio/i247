import { millisecondsPerHour, millisecondsPerMinute, minutesPerHour } from '../model/time-units.js';
import { z } from 'zod';
import { boardStageCounts, projectBoard } from '../board/board.js';
import { taskLabelEqual } from '../config/policy.js';
import type { FactoryConfig } from '../config/config.js';
import { localeMessages } from '../locales/locale-catalog.js';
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

export function boardBrief(data: z.infer<typeof schema>, language = 'en') {
  const copy = localeMessages(language).board.compact;
  const stages = Object.entries(data.stages).map(([stage, count]) => `${copy.stages[stage] ?? stage}=${count}`).join(' ');
  const advice = stalledBrief(data);
  return `${copy.heading(data.tasks)}; ${stages}\n${copy.counts(data.ready, data.waiting, data.backlog, data.openPrs)}${advice ? `\n${advice}` : ''}`;
}

type HumanTask = ReturnType<typeof projectBoard>['tasks'][number];
type BoardMessages = ReturnType<typeof localeMessages>['board']['human'];

function taskAge(task: HumanTask, now: number | undefined) {
  const elapsed = task.startedAt && now !== undefined ? now - Date.parse(task.startedAt) : NaN;
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

function elapsedWork(age: number, copy: BoardMessages) {
  const hours = Math.floor(age / millisecondsPerHour);
  const minutes = Math.floor(age / millisecondsPerMinute) % minutesPerHour;
  return copy.elapsed(hours, minutes);
}

function normLines(tasks: HumanTask[], copy: BoardMessages, now: number | undefined) {
  const rows = tasks.map(task => ({ task, age: taskAge(task, now) }));
  const over = rows.filter(row => row.age !== null && row.age > millisecondsPerHour);
  const unknown = rows.filter(row => row.age === null).length;
  const within = rows.length - over.length - unknown;
  const status = over.length ? `${copy.over}: ${copy.ratio(over.length, rows.length)}` : `${copy.within}: ${copy.ratio(within, rows.length)}`;
  const names: Record<string, string> = copy.stages;
  return [status, ...over.map(({ task, age }) => `#${task.issue} · ${copy.step(names[task.stage!] ?? task.stage!, elapsedWork(age!, copy))}`),
    ...(unknown ? [`${copy.unknownAge}: ${copy.ratio(unknown, rows.length)}`] : [])];
}

/** Unique owning board rows, including CI/review/delivery; triage never resets original work age. */
export function boardHumanBrief(data: z.infer<typeof schema>, language = 'en', now?: number) {
  const copy = localeMessages(language).board.human;
  const board = data.snapshot as ReturnType<typeof projectBoard> | undefined;
  const tasks = Array.isArray(board?.tasks) ? [...new Map(board.tasks.map(task => [task.issue, task])).values()] : null;
  if (tasks === null) return [copy.title, copy.counts(copy.unknown, copy.unknown, copy.unknown), copy.incomplete].join('\n');
  const active = tasks.filter(task => Boolean(task.stage));
  const ready = tasks.filter(task => !task.stage && task.facts.advisory.admission.state === 'yes').length;
  const backlog = tasks.length - active.length - ready;
  return [copy.title, copy.counts(ready, active.length, backlog), ...normLines(active, copy, now)].join('\n');
}
