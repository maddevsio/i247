import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { VerbRefusal } from '../model/verb-refusal.js';
import { millisecondsPerSecond } from '../model/time-units.js';
import type { observeT3ScheduleDestination } from '../runtime/t3-observe.js';
import type { scheduleStatus } from './schedule-observations.js';

type Row = ReturnType<typeof scheduleStatus>['schedules'][number];
type Observation = Awaited<ReturnType<typeof observeT3ScheduleDestination>>;
type Task = Observation['tasks'][number];
type Timing = Extract<Task['schedule'], { type: 'interval' | 'once' }>;

export function scheduleDestination(row: Row) {
  const [recipient, ...others] = row.recipients;
  for (const binding of row.recipients) {
    if (!binding.threadId || !binding.stateAvailable || binding.mismatch || binding.stale) {
      throw new VerbRefusal(`Observe and register the current T3 binding for recipient ${binding.role} with state bind; reconcile any stale receipt or pin.`);
    }
  }
  if (others.some(binding => binding.threadId !== recipient.threadId)) {
    throw new VerbRefusal('A T3 schedule targets one existing thread. Reconcile the configured audience and its bindings.');
  }
  return recipient.threadId!;
}

function timing(row: Row): Timing {
  const desired = row.desired.timing;
  return desired.kind === 'interval'
    ? { type: 'interval', everyMs: desired.intervalSeconds * millisecondsPerSecond }
    : { type: 'once', runAt: new Date(desired.at).toISOString() };
}

function parameters(project: string, row: Row, thread: Observation['thread']) {
  const { id: threadId, projectId, modelSelection, runtimeMode, interactionMode } = thread;
  const title = `i247:${project}:${row.id}`;
  const desired = { title, threadId, projectId, prompt: row.procedure.modelInput!, schedule: timing(row),
    threadMode: 'continue' as const, enabled: row.desired.enabled };
  const commandId = 'i247:' + createHash('sha256').update(JSON.stringify(desired)).digest('hex');
  return { ...desired, commandId, modelSelection, runtimeMode, interactionMode, workspaceStrategy: { type: 'root' } };
}

type Parameters = ReturnType<typeof parameters>;

function differences(task: Task, desired: Parameters) {
  const { projectId, threadId, prompt, schedule, threadMode } = desired;
  const actualTiming = task.schedule;
  const sameTiming = isDeepStrictEqual(actualTiming, schedule)
    || (actualTiming.type === 'once' && schedule.type === 'once' && Date.parse(actualTiming.runAt) === Date.parse(schedule.runAt));
  return [
    task.projectId !== projectId && 'projectId',
    task.threadId !== threadId && 'threadId',
    task.prompt !== prompt && 'prompt',
    task.enabled && !desired.enabled && 'enabled',
    !sameTiming && 'schedule',
    (task.threadMode ?? 'continue') !== threadMode && 'threadMode',
  ].filter((field): field is string => typeof field === 'string');
}

export function t3SchedulePlan(project: string, row: Row, observation: Observation) {
  const desired = parameters(project, row, observation.thread);
  const registered = new Set(row.observations.map(task => task.schedulerId));
  // Recognize manually created schedules by prompt on the bound thread as well as by canonical title or recorded ID.
  const matches = observation.tasks.filter(task => registered.has(task.id)
    || (task.projectId === desired.projectId && (task.title === desired.title || task.title === row.id
      || (task.threadId === desired.threadId && task.prompt === desired.prompt))));
  const candidates = matches.map(task => ({ task, differences: differences(task, desired) }));
  return { desired, candidates };
}
