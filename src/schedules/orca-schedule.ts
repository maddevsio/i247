import { requireT3ScheduleDrained } from '../runtime/t3-observe.js';
import { millisecondsPerMinute } from '../model/time-units.js';
import { isAbsolute } from 'node:path';
import { authorize } from '../config/authorization.js';
import type { FactoryConfig } from '../config/config.js';
import { orcaIntervalCron, type ScheduleDeclaration } from '../config/schedule-config.js';
import { resolveBinding } from '../config/state/bindings.js';
import { coreStore } from '../config/state/core-store.js';
import type { CoreState } from '../config/state/schema.js';
import { selectedConfigSource } from '../config/source.js';
import { VerbRefusal } from '../model/verb-refusal.js';
import { schedulerOwnership } from './schedule-ownership.js';
import { saveObservation } from './schedule-observations.js';
import { scheduleStore } from './schedule-store.js';
import { effectiveScheduleRevision } from './schedule-revision.js';
import { createOrcaAutomation, orcaAutomation, orcaAutomations, orcaRuns, orcaScheduleExecutable, orcaTarget, setOrcaEnabled,
  type OrcaAutomation } from './orca-schedule-host.js';

type Settings = Extract<ScheduleDeclaration, { backend: 'orca' }>;
const terminal = new Set(['completed', 'failed', 'cancelled', 'skipped_precheck', 'skipped']);

function installation(config: FactoryConfig) {
  const state = coreStore(config).read();
  if (state?.lifecycle !== 'initialized' || state.installation.project !== config.id ||
    state.installation.config !== selectedConfigSource(config) || state.recovery.hold ||
    state.maintenance || state.relocation || state.restoration) {
    throw new VerbRefusal('Orca schedule requires the selected initialized installation with recovery and maintenance released');
  }
  return state;
}

function scheduleName(state: CoreState, id: string) {
  return `i247:${state.installation.id}:${id}`;
}

function shellArgument(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function precheck(config: FactoryConfig, id: string, cli: string) {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  const source = selectedConfigSource(config);
  if (!launcher || !isAbsolute(launcher) || !source) throw new VerbRefusal('Use the installed i247 launcher to configure an Orca precheck');
  const command = [launcher, 'schedule', 'admit', '--config', source, '--id', id].map(shellArgument).join(' ');
  return `ORCA_CLI_COMMAND=${shellArgument(cli)} ${command}`;
}

function desired(config: FactoryConfig, id: string, state: CoreState, settings: Settings) {
  const binding = resolveBinding(config, settings.audience[0]);
  if (binding.session?.backend !== 'orca' || binding.session.surface !== 'chat' || binding.mismatch) throw new VerbRefusal('Verify the current Orca role binding before enabling this timer');
  const cron = orcaIntervalCron(settings.timing.intervalSeconds);
  const sessionId = binding.session.sessionId;
  const cli = orcaScheduleExecutable();
  return { name: scheduleName(state, id), cron, sessionId, bot: orcaTarget(sessionId), cli, precheck: precheck(config, id, cli), prompt: settings.contents.prompt };
}

function matches(timer: OrcaAutomation, plan: ReturnType<typeof desired>) {
  return timer.name === plan.name && timer.rrule === plan.cron && timer.timezone === 'UTC' &&
    timer.prompt === plan.prompt && timer.bot?.botId === plan.bot.id && timer.bot.runsIn === 'chat' &&
    timer.bot.chat.sessionId === plan.sessionId && timer.precheck?.command === plan.precheck;
}

function exactTimer(state: CoreState, id: string) {
  const name = scheduleName(state, id);
  const ids = new Set(Object.values(state.schedules ?? {}).filter(receipt => receipt.scheduleId === id && receipt.backend === 'orca')
    .map(receipt => receipt.schedulerId));
  for (const timer of orcaAutomations()) if (timer.name === name) ids.add(timer.id);
  if (ids.size > 1) throw new VerbRefusal('Multiple Orca timers claim this schedule; reconcile by exact timer ID');
  const [timerId] = ids;
  if (!timerId) return;
  const timer = orcaAutomation(timerId);
  if (timer.name !== name) throw new VerbRefusal('Orca timer name no longer matches the installation schedule; reconcile its ID');
  return timer;
}

export async function requireRetiredOwners(config: FactoryConfig, state: CoreState | undefined, id: string, backend: ScheduleDeclaration['backend']) {
  const prior = Object.values(state?.schedules ?? {}).filter(receipt => receipt.scheduleId === id && receipt.backend !== backend);
  if (prior.some(receipt => receipt.enabled !== false || receipt.availability !== 'observed')) {
    throw new VerbRefusal(`Schedule ${id}: verify retirement of the prior backend before enabling its replacement`);
  }
  for (const receipt of prior.filter(receipt => receipt.backend === 't3')) {
    await requireT3ScheduleDrained(receipt.schedulerId, [...new Set(Object.values(receipt.recipients))], config.t3?.environmentId);
  }
  for (const receipt of prior.filter(receipt => receipt.backend === 'orca')) {
    const timer = orcaAutomation(receipt.schedulerId);
    if (timer.enabled || orcaRuns(timer.id).some(run => !terminal.has(run.status))) {
      throw new VerbRefusal(`Schedule ${id}: prior Orca automation ${timer.id} has enabled or unresolved work`);
    }
  }
}

function requireNoPendingDigest(config: FactoryConfig, id: string) {
  const state = scheduleStore(config.root).read();
  if (Object.entries(state).some(([key, receipt]) => receipt.dispatchUnconfirmed && (JSON.parse(key) as string[])[0] === id)) {
    throw new VerbRefusal(`Schedule ${id}: reconcile the prior digest request before enabling a native timer`);
  }
}

function create(plan: ReturnType<typeof desired>, state: CoreState, id: string) {
  let created: string | undefined;
  try {
    created = createOrcaAutomation(['--name', plan.name, '--bot', plan.bot.name, '--runs-in', `chat:${plan.sessionId}`,
      '--trigger', plan.cron, '--timezone', 'UTC', '--prompt', plan.prompt, '--precheck', plan.precheck]);
  } catch { /* Reconcile the exact host inventory before permitting an explicit retry. */ }
  const observed = exactTimer(state, id);
  if (!observed || observed.enabled || (created !== undefined && observed.id !== created)) {
    throw new VerbRefusal('Orca disabled create could not be verified; inspect the exact host record before retrying');
  }
  return observed;
}

function setEnabled(timer: OrcaAutomation, enabled: boolean) {
  if (timer.enabled === enabled) return timer;
  try { setOrcaEnabled(timer.id, enabled); }
  catch { /* The response may be lost after the host changes the timer. */ }
  const current = orcaAutomation(timer.id);
  if (current.enabled !== enabled) throw new VerbRefusal('Orca enabled state could not be verified by ID');
  return current;
}

function nextRun(timer: OrcaAutomation) {
  return timer.enabled && timer.nextRunAt !== null ? new Date(timer.nextRunAt).toISOString() : null;
}

function lastFiring(timer: OrcaAutomation, runs: ReturnType<typeof orcaRuns>) {
  const run = runs.find(value => value.trigger === 'scheduled');
  if (!run) return;
  const target = run.chatSessionId;
  const turn = target && target === timer.bot?.chat.sessionId && run.status === 'completed' ? 'succeeded' : 'unknown';
  return { id: run.id, sessionId: target, turn };
}

function observe(config: FactoryConfig, state: CoreState, id: string, settings: Settings, timer: OrcaAutomation, ownerSession: string, orcaCli?: string) {
  const runs = orcaRuns(timer.id);
  if (!timer.enabled && runs.some(run => !terminal.has(run.status))) {
    throw new VerbRefusal('Orca timer disabled; wait for previously admitted runs before treating it as retired');
  }
  const sessionId = timer.bot?.chat.sessionId;
  const stored = saveObservation(config, {
    installationId: state.installation.id, scheduleId: id, backend: 'orca', schedulerId: timer.id,
    observedAt: new Date().toISOString(), source: 'Actual local Orca automation readback', availability: 'observed',
    enabled: timer.enabled, nextRunAt: nextRun(timer),
    ownerSession, orcaCli, recipients: sessionId ? { [settings.audience[0]]: sessionId } : {},
    acceptedRevision: timer.enabled ? effectiveScheduleRevision(config, settings) : null,
    timing: timer.enabled ? settings.timing : null, contents: timer.enabled ? settings.contents : null,
  });
  return { ...stored, firing: lastFiring(timer, runs) };
}

export async function applyOrcaSchedule(config: FactoryConfig, id: string, settings: Settings, ownerSession: string) {
  const release = schedulerOwnership(config, false, true);
  try {
    const state = installation(config);
    let timer = exactTimer(state, id);
    if (state.stop?.active || !settings.enabled) {
      return timer && observe(config, state, id, settings, setEnabled(timer, false), ownerSession);
    }
    await requireRetiredOwners(config, state, id, 'orca');
    requireNoPendingDigest(config, id);
    const plan = desired(config, id, state, settings);
    timer ??= create(plan, state, id);
    if (!matches(timer, plan)) throw new VerbRefusal('Existing Orca timer target, cadence or precheck differs; disable and reconcile the observed ID');
    if (timer.enabled) requireTimerOwner(state, id, timer.id, ownerSession, plan.cli);
    if (!timer.enabled && orcaRuns(timer.id).some(run => !terminal.has(run.status))) {
      throw new VerbRefusal('Prior Orca runs are unresolved; reconcile before enabling');
    }
    if (installation(config).stop?.active || !matches(timer, desired(config, id, state, settings))) {
      throw new VerbRefusal('STOP or target changed before Orca enablement');
    }
    if (!timer.enabled) observe(config, state, id, settings, timer, ownerSession, plan.cli);
    const enabled = setEnabled(timer, true);
    if (!matches(enabled, plan)) throw new VerbRefusal('Orca enable readback differs from the verified configuration');
    return observe(config, state, id, settings, enabled, ownerSession, plan.cli);
  } finally { release(); }
}

export async function admitOrcaSchedule(config: FactoryConfig, id: string) {
  const state = installation(config);
  const settings = config.scheduling?.schedules[id];
  if (!settings || settings.backend !== 'orca' || !settings.enabled || state.stop?.active) {
    throw new VerbRefusal('Orca scheduled run skipped by current configuration or STOP');
  }
  const cli = orcaScheduleExecutable(true);
  await requireRetiredOwners(config, state, id, 'orca');
  const owner = resolveBinding(config, settings.owner);
  if (!owner.session || owner.mismatch) throw new VerbRefusal('Orca scheduled run requires the verified schedule owner');
  authorize(config, { role: settings.owner, sessionId: owner.session.sessionId }, 'config.operational');
  const timer = exactTimer(state, id);
  if (!timer?.enabled || !matches(timer, desired(config, id, state, settings))) {
    throw new VerbRefusal('Orca scheduled run skipped because the timer or destination changed');
  }
  requireTimerOwner(state, id, timer.id, owner.session.sessionId, cli);
  requireNoOverlappingRun(timer.id);
  if (installation(config).stop?.active) throw new VerbRefusal('Orca scheduled run skipped by STOP');
}

function requireTimerOwner(state: CoreState, id: string, timerId: string, session: string, cli: string) {
  const evidence = Object.values(state.schedules ?? {}).find(receipt => receipt.backend === 'orca' &&
    receipt.schedulerId === timerId && receipt.scheduleId === id && receipt.ownerSession === session);
  if (!evidence) throw new VerbRefusal('Orca scheduled run requires an observed timer and unchanged owner session');
  if (evidence.orcaCli !== cli) throw new VerbRefusal('Orca CLI pin differs from the verified apply receipt; disable and reconcile the same timer');
}

function requireNoOverlappingRun(timerId: string) {
  const cutoff = Math.floor(Date.now() / millisecondsPerMinute) * millisecondsPerMinute;
  const unresolved = orcaRuns(timerId).filter(run => !terminal.has(run.status));
  if (unresolved.length > 1 || unresolved.some(run => run.trigger !== 'scheduled' ||
    run.scheduledFor !== cutoff || run.chatSessionId !== null)) {
    throw new VerbRefusal('Orca scheduled run skipped because an earlier run is unresolved');
  }
}

export function inspectOrcaSchedule(config: FactoryConfig, id: string) {
  try {
    const state = installation(config);
    const timer = exactTimer(state, id);
    if (!timer) return { id, status: 'missing' as const };
    const settings = config.scheduling?.schedules[id];
    const role = settings?.audience[0];
    const sessionId = timer.bot?.chat.sessionId;
    const firing = lastFiring(timer, orcaRuns(timer.id));
    return { id, status: 'observed' as const, timerId: timer.id, enabled: timer.enabled,
      nextRunAt: nextRun(timer),
      target: { role, backend: 'orca' as const, sessionId },
      firing,
    };
  } catch (error) {
    return { id, status: 'unavailable' as const, reason: (error as Error).message };
  }
}
