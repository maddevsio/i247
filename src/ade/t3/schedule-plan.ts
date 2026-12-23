import { everyWeekday, t3CalendarSchedule } from './calendar-schedule.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { VerbRefusal } from '../../model/verb-refusal.js';
import { millisecondsPerSecond } from '../../model/time-units.js';
import type { observeT3ScheduleDestination } from './observe.js';
import type { scheduleStatus } from '../../schedules/schedule-observations.js';

type Row = ReturnType<typeof scheduleStatus>['schedules'][number];
type Observation = Awaited<ReturnType<typeof observeT3ScheduleDestination>>;
type Task = Observation['tasks'][number];
type Timing = Extract<Task['schedule'], { type: 'interval' | 'once' | 'fixed_time' }>;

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

function timing(row: Row, timeZone: string): Timing {
  const desired = row.desired.timing;
  if (desired.kind === 'cron' || desired.kind === 'rrule') return t3CalendarSchedule(desired, timeZone);
  return desired.kind === 'interval'
    ? { type: 'interval', everyMs: desired.intervalSeconds * millisecondsPerSecond }
    : { type: 'once', runAt: new Date(desired.at).toISOString() };
}

function parameters(project: string, row: Row, { thread, timeZone }: Observation) {
  const { id: threadId, projectId, modelSelection, runtimeMode, interactionMode } = thread;
  const title = `i247:${project}:${row.id}`;
  const desired = { title, threadId, projectId, prompt: row.procedure.modelInput!, schedule: timing(row, timeZone),
    threadMode: 'continue' as const, enabled: row.desired.enabled };
  const commandId = 'i247:' + createHash('sha256').update(JSON.stringify(desired)).digest('hex');
  return { ...desired, commandId, modelSelection, runtimeMode, interactionMode, workspaceStrategy: { type: 'root' } };
}

type Parameters = ReturnType<typeof parameters>;

function sameTiming(actual: Task['schedule'], desired: Timing) {
  if (isDeepStrictEqual(actual, desired)) return true;
  if (actual.type === 'fixed_time' && desired.type === 'fixed_time') {
    return actual.timeOfDay === desired.timeOfDay
      && isDeepStrictEqual([...(actual.weekdays ?? everyWeekday)].sort(), desired.weekdays);
  }
  return actual.type === 'once' && desired.type === 'once' && Date.parse(actual.runAt) === Date.parse(desired.runAt);
}

function differences(task: Task, desired: Parameters) {
  const { projectId, threadId, prompt, schedule, threadMode } = desired;
  return [
    task.projectId !== projectId && 'projectId',
    task.threadId !== threadId && 'threadId',
    task.prompt !== prompt && 'prompt',
    task.enabled && !desired.enabled && 'enabled',
    !sameTiming(task.schedule, schedule) && 'schedule',
    (task.threadMode ?? 'continue') !== threadMode && 'threadMode',
  ].filter((field): field is string => typeof field === 'string');
}

const canonicalTitle = /^i247:[a-z][a-z0-9_-]*:[a-z][a-z0-9_-]*$/;

function matchesIdentity(task: Task, desired: Parameters, id: string, registered: Set<string>) {
  // A canonical title identifies its declaration, even if the thread and prompt agree with another one.
  if (task.title !== desired.title && canonicalTitle.test(task.title)) return false;
  return registered.has(task.id) || (task.projectId === desired.projectId
    && (task.title === desired.title || task.title === id
      || (task.threadId === desired.threadId && task.prompt === desired.prompt)));
}

export function t3SchedulePlan(project: string, row: Row, observation: Observation) {
  const desired = parameters(project, row, observation);
  const registered = new Set(row.observations.map(task => task.schedulerId));
  const matches = observation.tasks.filter(task => matchesIdentity(task, desired, row.id, registered));
  const candidates = matches.map(task => ({ task, differences: differences(task, desired) }));
  return { desired, candidates };
}
