import { millisecondsPerSecond } from '../model/time-units.js';
import { retainThreadObservations } from '../sensors/thread-observation/retention.js';
import { coreStore } from '../config/state/core-store.js';
import { localeMessages } from '../locales/locale-catalog.js';
import { TelegramDeliveryFailure } from '../notifications/telegram-driver.js';
import { eligibleWorkerRoles } from '../sensors/thread-observation/current-roster.js';
import { activeWorkerCount } from '../notifications/worker-digest.js';
import { compactDigest } from '../notifications/compact-digest.js';
import { hasQuotaBreach } from '../notifications/quota-advice.js';
import type { CapacitySnapshot } from '../capacity/capacity-schema.js';
import { projectedThrottle } from '../throttle/throttle-runtime.js';
import { scheduleThread, scheduleDriver } from './schedule-routing.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { sense, senseSnapshots, type AcquiredSense } from '../sensors/sense.js';
import { type SendDriver, type DigestMessage } from './schedule-driver.js';
import { scheduleComparison } from './schedule-comparison.js';
import { scheduleStore, type ScheduleState } from './schedule-store.js';
import { pendingScheduleObligation, recordRunnerObservation, runnerScheduleCompleted } from './schedule-observations.js';
import type { CoreState } from '../config/state/state-schema.js';
import { resolveBinding } from '../config/state/bindings.js';
import { scheduledTeamAdvice } from '../sensors/team-advice.js';
import { teamAdviceSettings } from '../config/sensor-config.js';
import { schedulerOwnership } from './schedule-ownership.js';
import { observeSchedule, type ScheduleAcquisitions } from './schedule-acquisition.js';
import { T3DispatchRefused } from '../runtime/t3-orchestration-rpc.js';

interface Dependencies { now?: () => number; driver?: SendDriver; sendOwnerNow?: boolean }
type Delivery = DigestMessage & { status: 'dry-run' | 'sent' };
type Report = NonNullable<DigestMessage['digest']>;
type Store = ReturnType<typeof scheduleStore>;
type Schedule = Extract<NonNullable<FactoryConfig['scheduling']>['schedules'][string], { backend: 'i247' }>;
type AudienceContext = { state: ScheduleState; store: Store; now: number; dryRun: boolean; driver?: SendDriver; core?: CoreState; sendOwnerNow?: boolean; observations: ScheduleAcquisitions };

function currentAudienceThread(config: FactoryConfig, id: string, role: string) {
  const binding = resolveBinding(config, role);
  if (binding.mismatch || binding.registered?.status === 'stale' || binding.stateStatus !== 'available') throw new VerbRefusal(`Schedule ${id}: reconcile obsolete or unavailable binding for ${role} before acquisition or delivery`);
  const threadId = scheduleThread(config, role);
  if (!threadId) throw new VerbRefusal(`Schedule ${id}: no thread for ${role}`);
  return threadId;
}

function acquiredCycle(config: FactoryConfig, report: Report, context: AudienceContext): AcquiredSense {
  return { report, snapshots: senseSnapshots(config, report, context.core, context.now) };
}

function scheduledAdvice(config: FactoryConfig, report: Report, cycle: AcquiredSense, previous: ScheduleState[string] | undefined, role: string) {
  const settings = teamAdviceSettings(config);
  if (!settings || !report.teamAdvice) return { report, memory: undefined, freshAdvice: false };
  const result = scheduledTeamAdvice({ ...cycle.snapshots, config, settings }, report.teamAdvice, previous, role);
  return { report: { ...report, teamAdvice: result.evaluation }, memory: result.memory, freshAdvice: result.freshAdvice };
}

function digestIntent(report: Report, previous: ScheduleState[string] | undefined, condition: string, comparison: ReturnType<typeof scheduleComparison>, freshAdvice: boolean) {
  const advice = Boolean(report.teamAdvice?.advice.length);
  const urgent = report.sensors.some(sensor => sensor.actNow || capacityBreach(sensor, report.project));
  const active = urgent || advice || Boolean(comparison.stalled);
  const changed = condition === 'threshold'
    ? thresholdChanged(active, previous, comparison.stalled)
    : comparison.data !== previous?.data;
  const retry = !previous?.dispatchUnconfirmed && (previous?.failed || freshAdvice);
  return { active, urgent, send: Boolean((report.sensors.length || advice) && (retry || changed)) };
}

function thresholdChanged(active: boolean, previous: ScheduleState[string] | undefined, stalled: string | undefined) {
  return active && (!previous?.active || Boolean(stalled && stalled !== previous.stalled));
}

function capacityBreach(sensor: Report['sensors'][number], project: string) {
  return sensor.id === 'capacity' && sensor.status === 'observed' && hasQuotaBreach(sensor.data as CapacitySnapshot, project);
}

function newDigestReceipt(context: AudienceContext, key: string, comparison: ReturnType<typeof scheduleComparison>, active: boolean,
  scheduledSend: boolean, teamAdvice: ScheduleState[string]['teamAdvice']) {
  const previous = context.state[key];
  const send = scheduledSend || context.sendOwnerNow === true && !previous?.dispatchUnconfirmed;
  const dispatchUnconfirmed = send ? undefined : previous?.dispatchUnconfirmed;
  context.state[key] = { at: context.now, ...comparison, active, failed: send || Boolean(dispatchUnconfirmed), dispatchUnconfirmed, teamAdvice };
  if (!context.dryRun) context.store.save(context.state);
  return send;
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

function observedWorkers(config: FactoryConfig, report: Report) {
  const sensor = report.sensors.find(sensor => sensor.id === 'thread-observation' && sensor.status === 'observed');
  return activeWorkerCount(config, sensor?.data, Date.parse(report.observedAt));
}

function audienceDigest(config: FactoryConfig, role: string, report: Report, detailed: boolean) {
  const language = config.roles[role]?.language ?? config.language;
  const timezone = Object.values(config.notifications?.channels ?? {}).find(channel => channel.timezone)?.timezone;
  const thresholds = Object.fromEntries(report.sensors.map(sensor => [sensor.id, config.sensors?.[sensor.id]?.thresholds ?? []]));
  const context = role === 'owner' ? undefined : { thresholds };
  const text = compactDigest(report, detailed, language, detailed || context ? timezone : undefined, context);
  const noBoard = detailed && report.sensors.some(sensor => sensor.id === 'capacity') && !report.sensors.some(sensor => sensor.id === 'board');
  return noBoard ? `${text}\n\n${localeMessages(language).noBoard}` : text;
}

async function runAudience(config: FactoryConfig, project: string, id: string, settings: Schedule, role: string,
  context: AudienceContext, cycle: AcquiredSense) {
  const { state, store, now, dryRun, driver } = context;
  const threadId = currentAudienceThread(config, id, role);
  const key = audienceKey(id, settings, role, threadId);
  const previous = state[key];
  const capacityDetail = config.roles[role]?.permissions.includes('supervision.read') === true;
  const evaluation = withCapacityPolicy(config, project, await sense(config, project, undefined, role, cycle));
  const scheduled = scheduledAdvice(config, evaluation, cycle, previous, role);
  const report = scheduled.report;
  if (!dryRun) retainThreadObservations(config, report);
  const data = audienceDigest(config, role, report, capacityDetail);
  const comparison = scheduleComparison(evaluation, previous, now, config.policy.capacityFreshMs);
  const workersConfigured = role === 'owner' && config.sensors?.['thread-observation']?.enabled
    && settings.contents.sensors.includes('thread-observation') && eligibleWorkerRoles(config).length > 0;
  const activeWorkers = workersConfigured ? observedWorkers(config, cycle.report) : undefined;
  if (workersConfigured) comparison.data += JSON.stringify({ activeWorkers });
  const { active, urgent, send: scheduledSend } = digestIntent(report, previous, settings.contents.condition, comparison, scheduled.freshAdvice);
  // Dry-run intents stay local to this pass; every declaration retains its own comparison receipt.
  if (!newDigestReceipt(context, key, comparison, active, scheduledSend, scheduled.memory)) return;
  const message = { role, threadId, capacityDetail, activeWorkers, message: `${config.scheduling!.alias} ${project} · ${id}\n${data}` };
  if (dryRun) return { ...message, status: 'dry-run' as const };
  const receipt = state[key];
  const steer = settings.steerWhen === 'urgent' ? urgent : settings.delivery === 'steer';
  const sender = scheduleDriver(config, { id, role, active, steer }, () => {
    receipt.dispatchUnconfirmed = true;
    store.save(state);
  }, driver);
  const delivered = await deliverDigest(sender, { ...message, digest: report }, previous, receipt, () => store.save(state));
  delete receipt.dispatchUnconfirmed;
  receipt.failed = false;
  store.save(state);
  if (delivered === 'unchanged') return;
  return { ...message, ...delivered, status: 'sent' as const };
}

function audienceKey(id: string, settings: Schedule, role: string, threadId: string) {
  return JSON.stringify(settings.timing.kind === 'once' ? [id, role, 'once', settings.timing.at] : [id, role, threadId]);
}

function recordPass(config: FactoryConfig, id: string, settings: Schedule, context: AudienceContext, executionFailed: boolean) {
  const { state, now, sendOwnerNow } = context;
  const attempts = settings.audience.map(role => state[audienceKey(id, settings, role, scheduleThread(config, role) ?? '')]);
  const failed = executionFailed || attempts.some(value => value?.dispatchUnconfirmed);
  const completed = !failed && settings.timing.kind === 'once' && attempts.every(value => value && !value.failed);
  const attempted = attempts.some(value => value?.at === now);
  const timing = settings.timing;
  const next = timing.kind === 'once' ? timing.at
    : new Date(Math.min(...attempts.map(value => value ? value.at + timing.intervalSeconds * millisecondsPerSecond : now))).toISOString();
  const at = new Date(now).toISOString();
  recordRunnerObservation(config, id, settings, { now, enabled: !completed && !sendOwnerNow, nextRunAt: completed || sendOwnerNow ? null : next,
    lastAttempt: failed || attempted ? { at, result: failed ? 'failed' : 'success' } : undefined,
    completedAt: completed ? new Date(Math.max(...attempts.map(value => value!.at))).toISOString() : undefined });
}

async function runDeclaration(config: FactoryConfig, project: string, id: string, settings: Schedule, context: AudienceContext) {
  const messages: Delivery[] = [];
  let failed = false;
  try {
    const due = [...new Set(settings.audience)].filter(role => {
      const thread = currentAudienceThread(config, id, role);
      return scheduleDue(settings, context.state[audienceKey(id, settings, role, thread)], context.now, context.sendOwnerNow);
    });
    if (!due.length) return messages;
    const cycle = acquiredCycle(config, await observeSchedule(config, project, settings.contents.sensors, due, context.observations), context);
    const errors: unknown[] = [];
    for (const role of due) {
      try {
        const result = await runAudience(config, project, id, settings, role, context, cycle);
        if (result) messages.push(result);
      } catch (error) { errors.push(error); }
    }
    if (errors.length) throw errors[0];
    return messages;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (!context.dryRun) recordPass(config, id, settings, context, failed);
  }
}

function admittedSchedules(config: FactoryConfig, core: CoreState | undefined, work: [string, Schedule][], now: number) {
  const unfinished = work.filter(([id, settings]) => !runnerScheduleCompleted(core, id, settings));
  return core?.stop?.active ? unfinished.filter(([id]) => pendingScheduleObligation(config, core, id, now)) : unfinished;
}

async function prepareDueSnapshots(config: FactoryConfig, project: string, selected: [string, Schedule][], context: AudienceContext) {
  const failures = new Map<string, unknown>();
  for (const [id, settings] of selected) {
    try {
      const due = settings.audience.filter(role => scheduleDue(settings,
        context.state[audienceKey(id, settings, role, currentAudienceThread(config, id, role))], context.now, context.sendOwnerNow));
      if (due.length) await observeSchedule(config, project, settings.contents.sensors, due, context.observations);
    }
    catch (error) { failures.set(id, error); }
  }
  return failures;
}

function rethrowAcquisitionFailure(config: FactoryConfig, id: string, settings: Schedule, context: AudienceContext,
  failure: Awaited<ReturnType<typeof prepareDueSnapshots>>) {
  if (!failure.has(id)) return;
  if (!context.dryRun) recordPass(config, id, settings, context, true);
  throw failure.get(id);
}

async function dispatchPreparedDeclarations(config: FactoryConfig, project: string, selected: [string, Schedule][],
  context: AudienceContext, failures: Awaited<ReturnType<typeof prepareDueSnapshots>>) {
  const messages: Delivery[] = [], errors: unknown[] = [];
  for (const [id, settings] of selected) {
    try {
      rethrowAcquisitionFailure(config, id, settings, context, failures);
      messages.push(...await runDeclaration(config, project, id, settings, context));
    } catch (error) { errors.push(error); }
  }
  if (errors.length) throw errors[0];
  return messages;
}

function scheduleDue(settings: Schedule, previous: ScheduleState[string] | undefined, now: number, sendOwnerNow?: boolean) {
  if (sendOwnerNow) return true;
  if (settings.timing.kind === 'interval') return !previous || now - previous.at >= settings.timing.intervalSeconds * millisecondsPerSecond;
  return now >= Date.parse(settings.timing.at) && (!previous || previous.failed && !previous.dispatchUnconfirmed);
}

async function deliverDigest(driver: SendDriver, message: DigestMessage, previous: ScheduleState[string] | undefined,
  receipt: ScheduleState[string], save: () => void) {
  const label = `${message.role}/${message.threadId}`;
  if (previous?.failed && previous.dispatchUnconfirmed === undefined) process.stderr.write(`Schedule ${label}: retrying digest after uncertain delivery; duplicates possible\n`);
  try { return await driver.send(message); }
  catch (error) {
    if (error instanceof T3DispatchRefused) {
      receipt.dispatchUnconfirmed = false;
      save();
      throw new VerbRefusal(`Schedule ${label}: ${error.message}`);
    }
    if (receipt.dispatchUnconfirmed) throw new VerbRefusal(`Schedule ${label}: T3 delivery acknowledgement unavailable; outcome unknown; inspect the recipient queue and chat`);
    const detail = error instanceof TelegramDeliveryFailure ? `; ${error.message}` : '';
    throw new VerbRefusal(`Schedule ${label}: delivery failed; outcome unknown; digest will retry at the next due interval${detail}`);
  }
}

function runnerScheduling(config: FactoryConfig, project: string) {
  if (config.id !== project) throw new VerbRefusal('Project identity mismatch; select an installation with --config');
  if (!config.scheduling) throw new VerbRefusal('Project has no scheduling configuration');
  return config.scheduling;
}

function scheduleCandidates(work: [string, Schedule][], sendOwnerNow?: boolean) {
  if (!sendOwnerNow) return work;
  const owners = work.filter(([, settings]) => settings.timing.kind === 'interval'
    && settings.audience.length === 1 && settings.audience[0] === 'owner');
  if (owners.length !== 1) throw new VerbRefusal('Immediate owner digest requires exactly one enabled i247 interval schedule with owner as its only recipient');
  return owners;
}

/** Own the existing lock across one pass or an entire foreground loop. */
export function scheduleRunner(config: FactoryConfig, project: string, dryRun = false, dependencies: Dependencies = {}, loop = false) {
  const target = config;
  runnerScheduling(config, project);
  const store = scheduleStore(target.root);
  const release = schedulerOwnership(config, loop, dryRun);
  return {
    release,
    async pass(config = target) {
      const scheduling = runnerScheduling(config, project);
      const work = Object.entries(scheduling.schedules).filter((entry): entry is [string, Schedule] => entry[1].backend === 'i247' && entry[1].enabled);
      const core = coreStore(config).read();
      const now = (dependencies.now ?? Date.now)();
      const sendOwnerNow = dependencies.sendOwnerNow;
      const candidates = scheduleCandidates(work, sendOwnerNow);
      const selected = admittedSchedules(config, core, candidates, now);
      if (core?.stop?.active && selected.length === 0) return { version: 1, kind: 'schedule', project, dryRun, messages: [] as Delivery[], stopped: core.stop };
      if (core && (core.lifecycle !== 'initialized' || core.recovery.hold || core.maintenance || core.relocation || core.restoration)) return { version: 1, kind: 'schedule', project, dryRun, messages: [] as Delivery[], blocked: 'Initialization/recovery or maintenance pending' };
      const context: AudienceContext = { state: store.read(), store, now, dryRun, driver: dependencies.driver, core, sendOwnerNow, observations: new Map() };
      const failures = await prepareDueSnapshots(config, project, selected, context);
      const messages = await dispatchPreparedDeclarations(config, project, selected, context, failures);
      return { version: 1, kind: 'schedule', project, dryRun, messages };
    },
  };
}

/** Persist delivery intent before sending a digest. */
export async function runSchedules(config: FactoryConfig, project: string, dryRun = false, dependencies: Dependencies = {}) {
  const runner = scheduleRunner(config, project, dryRun, dependencies);
  try { return await runner.pass(); }
  finally { runner.release(); }
}
