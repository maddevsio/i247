import { retainThreadObservations } from '../sensors/thread-observation/retention.js';
import { coreStore } from '../config/state/core-store.js';
import { TelegramDeliveryFailure } from '../notifications/telegram-driver.js';
import { boardStalledRows } from '../sensors/board-summary.js';
import { activeWorkerCount } from '../notifications/worker-digest.js';
import { compactDigest } from '../notifications/compact-digest.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { projectedThrottle } from '../throttle/throttle-runtime.js';
import { scheduleThread, scheduleDriver } from './schedule-routing.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { sense, senseSnapshots } from '../sensors/sense.js';
import { type SendDriver, type DigestMessage } from './schedule-driver.js';
import { scheduleComparison } from './schedule-comparison.js';
import { scheduleStore, type ScheduleState } from './schedule-store.js';
import { pendingScheduleObligation, recordRunnerObservation, runnerScheduleCompleted } from './schedule-observations.js';
import type { CoreState } from '../config/state/state-schema.js';
import { resolveBinding } from '../config/state/bindings.js';
import { observationAudience } from '../sensors/thread-observation/subjects.js';
import { scheduledTeamAdvice } from '../sensors/team-advice.js';
import { teamAdviceSettings } from '../config/sensor-config.js';
import { schedulerOwnership, type SchedulerLease } from './schedule-ownership.js';

interface Dependencies { now?: () => number; driver?: SendDriver }
type Delivery = DigestMessage & { status: 'dry-run' | 'sent' };
type Report = NonNullable<DigestMessage['digest']>;
type Store = ReturnType<typeof scheduleStore>;
type Schedule = Extract<NonNullable<FactoryConfig['scheduling']>['schedules'][string], { backend: 'i247' }>;
type AudienceContext = { state: ScheduleState; store: Store; now: number; dryRun: boolean; driver?: SendDriver; core?: CoreState; observations: Map<string, Report>; snapshots?: Cycle['snapshots'] };
type Cycle = Extract<NonNullable<Parameters<typeof sense>[4]>, { report: unknown }>;

function currentAudienceThread(config: FactoryConfig, id: string, role: string) {
  const binding = resolveBinding(config, role);
  if (binding.mismatch || binding.registered?.status === 'stale' || binding.stateStatus !== 'available') throw new VerbRefusal(`Schedule ${id}: reconcile obsolete or unavailable binding for ${role} before acquisition or delivery`);
  const threadId = scheduleThread(config, role);
  if (!threadId) throw new VerbRefusal(`Schedule ${id}: no thread for ${role}`);
  return threadId;
}

async function observe(config: FactoryConfig, project: string, settings: Schedule, roles: string[], acquired: Map<string, Report>) {
  // Sequential: a later synchronous reader such as the board must not block an earlier asynchronous collector's deadline callbacks.
  const reports: Awaited<ReturnType<typeof sense>>[] = [];
  for (const id of new Set(settings.contents.sensors)) {
    const audience = config.sensors?.[id]?.audience ?? [];
    if (audience.length && !roles.some(role => audience.includes(role))) continue;
    if (id === 'thread-observation' && !roles.some(role => observationAudience(config, audience).includes(role))) continue;
    let report = acquired.get(id);
    if (!report) { report = await sense(config, project, id, undefined, { shared: true }); acquired.set(id, report); }
    reports.push(report);
  }
  const sensors = reports.flatMap(report => report.sensors);
  return { version: 1, kind: 'sense', project, observedAt: new Date().toISOString(), sensors };
}

function acquiredCycle(config: FactoryConfig, report: Report, context: AudienceContext): Cycle {
  const acquired = { ...report, sensors: [...context.observations.values()].flatMap(value => value.sensors) };
  return { report, snapshots: context.snapshots ?? senseSnapshots(config, acquired, context.core, context.now) };
}

function scheduledAdvice(config: FactoryConfig, report: Report, cycle: Cycle, previous: ScheduleState[string] | undefined, role: string) {
  const settings = teamAdviceSettings(config);
  if (!settings || !report.teamAdvice) return { report, memory: undefined, freshAdvice: false };
  const result = scheduledTeamAdvice({ ...cycle.snapshots, config, settings }, report.teamAdvice, previous, role);
  return { report: { ...report, teamAdvice: result.evaluation }, memory: result.memory, freshAdvice: result.freshAdvice };
}

function digestIntent(report: Report, previous: ScheduleState[string] | undefined, condition: string, comparison: ReturnType<typeof scheduleComparison>, freshAdvice: boolean) {
  const advice = Boolean(report.teamAdvice?.advice.length);
  const active = report.sensors.some(sensor => sensor.actNow) || advice || Boolean(comparison.stalled);
  const changed = condition === 'threshold'
    ? active && (!previous?.active || Boolean(comparison.stalled && comparison.stalled !== previous.stalled))
    : comparison.data !== previous?.data;
  return { active, send: Boolean((report.sensors.length || advice) && (previous?.failed || freshAdvice || changed)) };
}

function advicePrevious(config: FactoryConfig, state: ScheduleState, previous: ScheduleState[string] | undefined, role: string, thread: string) {
  if (previous?.failed) return previous;
  const receipts = Object.entries(config.scheduling!.schedules).flatMap(([id, settings]) => {
    if (settings.backend !== 'i247' || settings.timing.kind !== 'interval') return [];
    const receipt = state[audienceKey(id, settings, role, thread)];
    return receipt?.teamAdvice ? [receipt] : [];
  }).sort((a, b) => b.at - a.at);
  return receipts.length ? { ...receipts[0], failed: false } : previous;
}

/** Enrich delivery from the acquired snapshot; comparison retains the stable sensor brief. */
function withCapacityPolicy(config: FactoryConfig, project: string, report: Report): Report {
  const sensor = report.sensors.find(item => item.id === 'capacity' && item.status === 'observed');
  if (!sensor) return report;
  const data = sensor.data as CapacitySnapshot & { throttling?: unknown };
  if (data.throttling !== undefined) return report;
  const throttling = projectedThrottle(config, data);
  if (!throttling) return report;
  return { ...report, sensors: report.sensors.map(item => item === sensor
    ? { ...item, data: { ...(item.data as CapacitySnapshot), throttling: { [project]: throttling } } }
    : item) } as Report;
}

function observedWorkers(config: FactoryConfig, observations: Map<string, Report>, observedAt: string) {
  const sensor = observations.get('thread-observation')?.sensors.find(sensor => sensor.id === 'thread-observation' && sensor.status === 'observed');
  return activeWorkerCount(config, sensor?.data, Date.parse(observedAt));
}

function supervisionCycle(cycle: Cycle, context: AudienceContext): Cycle {
  const board = cycle.report.sensors.some(sensor => sensor.id === 'capacity') ? context.observations.get('board')?.sensors ?? [] : [];
  return { ...cycle, report: { ...cycle.report, sensors: [...cycle.report.sensors,
    ...board.filter(sensor => sensor.status === 'observed' && boardStalledRows(sensor.data as Parameters<typeof boardStalledRows>[0]).length
      && !cycle.report.sensors.some(existing => existing.id === sensor.id))] } };
}

function audienceDigest(config: FactoryConfig, role: string, report: Report, delivered: Report, detailed: boolean) {
  const language = config.roles[role]?.language ?? config.language;
  const timezone = Object.values(config.notifications?.channels ?? {}).find(channel => channel.timezone)?.timezone;
  const actors = Object.entries(config.roles).filter(([, settings]) => settings.permissions.includes('task.assign')).map(([id, settings]) => settings.alias ?? id);
  return compactDigest(detailed ? delivered : report, detailed, detailed ? language : 'en', detailed ? timezone : undefined,
    { recipient: config.roles[role]?.alias ?? role, assignmentActors: actors });
}

async function runAudience(config: FactoryConfig, project: string, id: string, settings: Schedule, role: string,
  context: AudienceContext, cycle: Cycle) {
  const { state, store, now, dryRun, driver } = context;
  const threadId = currentAudienceThread(config, id, role);
  const key = audienceKey(id, settings, role, threadId);
  const previous = state[key];
  if (!scheduleDue(settings, previous, now)) return;
  const capacityDetail = config.roles[role]?.permissions.includes('supervision.read') === true;
  const supplied = capacityDetail ? supervisionCycle(cycle, context) : cycle;
  const evaluation = await sense(config, project, undefined, role, supplied);
  const scheduled = scheduledAdvice(config, evaluation, cycle, advicePrevious(config, state, previous, role, threadId), role);
  const report = scheduled.report;
  if (!dryRun) retainThreadObservations(config, report);
  const deliveryReport = withCapacityPolicy(config, project, report);
  const data = audienceDigest(config, role, report, deliveryReport, capacityDetail);
  const comparison = scheduleComparison(evaluation, previous, now, config.policy.capacityFreshMs);
  const { active, send } = digestIntent(report, previous, settings.contents.condition, comparison, scheduled.freshAdvice);
  // Dry-run intents live only in this disposable pass, so declarations still share dedupe without persistence.
  state[key] = { at: now, ...comparison, active, failed: send, teamAdvice: scheduled.memory };
  if (!dryRun) store.save(state);
  if (!send) return;
  const activeWorkers = observedWorkers(config, context.observations, report.observedAt);
  const message = { role, threadId, capacityDetail, activeWorkers, message: `${config.scheduling!.alias} ${project} · ${id}\n${data}` };
  if (dryRun) return { ...message, status: 'dry-run' as const };
  await deliverDigest(scheduleDriver(config, role, active, driver),
    { ...message, digest: deliveryReport }, previous);
  state[key].failed = false;
  store.save(state);
  return { ...message, status: 'sent' as const };
}

function audienceKey(id: string, settings: Schedule, role: string, threadId: string) {
  return JSON.stringify(settings.timing.kind === 'once' ? [id, role, 'once', settings.timing.at] : [id, role, threadId]);
}

function recordPass(config: FactoryConfig, id: string, settings: Schedule, state: ScheduleState, now: number, failed = false) {
  const attempts = settings.audience.map(role => state[audienceKey(id, settings, role, scheduleThread(config, role) ?? '')]);
  const completed = !failed && settings.timing.kind === 'once' && attempts.every(value => value && !value.failed);
  const attempted = attempts.some(value => value?.at === now);
  const timing = settings.timing;
  const next = timing.kind === 'once' ? timing.at
    : new Date(Math.min(...attempts.map(value => (value?.at ?? now) + timing.intervalSeconds * 1000))).toISOString();
  const at = new Date(now).toISOString();
  recordRunnerObservation(config, id, settings, { now, enabled: !completed, nextRunAt: completed ? null : next,
    lastAttempt: failed || attempted ? { at, result: failed ? 'failed' : 'success' } : undefined,
    completedAt: completed ? new Date(Math.max(...attempts.map(value => value!.at))).toISOString() : undefined });
}

async function runDeclaration(config: FactoryConfig, project: string, id: string, settings: Schedule, context: AudienceContext) {
  const messages: Delivery[] = [];
  try {
    const due = [...new Set(settings.audience)].filter(role => {
      const thread = currentAudienceThread(config, id, role);
      return scheduleDue(settings, context.state[audienceKey(id, settings, role, thread)], context.now);
    });
    if (due.length) {
      const cycle = acquiredCycle(config, await observe(config, project, settings, due, context.observations), context);
      for (const role of new Set(settings.audience)) {
        const result = await runAudience(config, project, id, settings, role, context, cycle);
        if (result) messages.push(result);
      }
    }
  } catch (error) {
    if (!context.dryRun) recordPass(config, id, settings, context.state, context.now, true);
    throw error;
  }
  if (!context.dryRun) recordPass(config, id, settings, context.state, context.now);
  return messages;
}

function admittedSchedules(config: FactoryConfig, core: CoreState | undefined, work: [string, Schedule][], now: number) {
  const unfinished = work.filter(([id, settings]) => !runnerScheduleCompleted(core, id, settings));
  return core?.stop?.active ? unfinished.filter(([id]) => pendingScheduleObligation(config, core, id, now)) : unfinished;
}

async function prepareDueSnapshots(config: FactoryConfig, project: string, selected: [string, Schedule][], context: AudienceContext) {
  let failure: { id: string; error: unknown } | undefined;
  for (const [id, settings] of selected) {
    try {
      const due = settings.audience.filter(role => scheduleDue(settings,
        context.state[audienceKey(id, settings, role, currentAudienceThread(config, id, role))], context.now));
      if (due.length) await observe(config, project, settings, due, context.observations);
    }
    catch (error) { failure = { id, error }; break; }
  }
  const acquired = [...context.observations.values()].at(-1);
  if (acquired) context.snapshots = acquiredCycle(config, acquired, context).snapshots;
  return failure;
}

function rethrowAcquisitionFailure(config: FactoryConfig, id: string, settings: Schedule, context: AudienceContext,
  failure: Awaited<ReturnType<typeof prepareDueSnapshots>>) {
  if (failure?.id !== id) return;
  if (!context.dryRun) recordPass(config, id, settings, context.state, context.now, true);
  throw failure.error;
}

function scheduleDue(settings: Schedule, previous: ScheduleState[string] | undefined, now: number) {
  if (settings.timing.kind === 'interval') return !previous || now - previous.at >= settings.timing.intervalSeconds * 1000;
  return now >= Date.parse(settings.timing.at) && (!previous || previous.failed);
}

async function deliverDigest(driver: SendDriver, message: DigestMessage, previous: ScheduleState[string] | undefined) {
  const label = `${message.role}/${message.threadId}`;
  if (previous?.failed) process.stderr.write(`Schedule ${label}: retrying digest after uncertain delivery; duplicates possible\n`);
  try { await driver.send(message); }
  catch (error) {
    const detail = error instanceof TelegramDeliveryFailure ? `; ${error.message}` : '';
    throw new VerbRefusal(`Schedule ${label}: delivery failed; outcome unknown; digest will retry at the next due interval${detail}`);
  }
}

function runnerScheduling(config: FactoryConfig, project: string) {
  if (config.id !== project) throw new VerbRefusal('Project identity mismatch; select an installation with --config');
  if (!config.scheduling) throw new VerbRefusal('Project has no scheduling configuration');
  return config.scheduling;
}

/** Own the existing lock across one pass or an entire foreground loop. */
export function scheduleRunner(config: FactoryConfig, project: string, dryRun = false, dependencies: Dependencies = {}, ownership?: SchedulerLease) {
  const target = config;
  runnerScheduling(config, project);
  const store = scheduleStore(target.root);
  const lease = ownership ?? schedulerOwnership(config, false, dryRun);
  try { if (!dryRun) lease.register(); }
  catch (error) { lease.release(); throw error; }
  return {
    release: lease.release,
    async pass(config = target) {
      const scheduling = runnerScheduling(config, project);
      const work = Object.entries(scheduling.schedules).filter((entry): entry is [string, Schedule] => entry[1].backend === 'i247' && entry[1].enabled);
      const core = coreStore(config).read();
      const now = (dependencies.now ?? Date.now)();
      const selected = admittedSchedules(config, core, work, now);
      if (core?.stop?.active && selected.length === 0) return { version: 1, kind: 'schedule', project, dryRun, messages: [] as Delivery[], stopped: core.stop };
      if (core && (core.lifecycle !== 'initialized' || core.recovery.hold || core.maintenance || core.relocation || core.restoration)) return { version: 1, kind: 'schedule', project, dryRun, messages: [] as Delivery[], blocked: 'Initialization/recovery or maintenance pending' };
      const context: AudienceContext = { state: store.read(), store, now, dryRun, driver: dependencies.driver, core, observations: new Map<string, Report>() };
      const messages: Delivery[] = [];
      const failure = await prepareDueSnapshots(config, project, selected, context);
      for (const [id, settings] of selected) {
        rethrowAcquisitionFailure(config, id, settings, context, failure);
        messages.push(...await runDeclaration(config, project, id, settings, context));
      }
      return { version: 1, kind: 'schedule', project, dryRun, messages };
    },
  };
}

/** Persist intent before a send; uncertain digests retry at the next due interval. */
export async function runSchedules(config: FactoryConfig, project: string, dryRun = false, dependencies: Dependencies = {}) {
  const runner = scheduleRunner(config, project, dryRun, dependencies);
  try { return await runner.pass(); }
  finally { runner.release(); }
}
