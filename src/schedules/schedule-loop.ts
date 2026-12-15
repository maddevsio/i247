import { millisecondsPerSecond, secondsPerMinute } from '../model/time-units.js';
import { isDeepStrictEqual } from 'node:util';
import { watchConfigChanges } from '../config/file.js';
import { coreStore } from '../config/state/core-store.js';
import { acceptConfiguration } from '../config/state/config-adoption.js';
import type { FactoryConfig } from '../config/config.js';
import { scheduleRunner } from './schedule-run.js';
import { activeRuntimeSha, loadedRuntime } from '../runtime/loaded-runtime.js';
import { resolve } from 'node:path';
import { scheduleLoopReporter } from './schedule-loop-observation.js';
import { retireDisabledSchedules } from './schedule-ownership.js';

type Changes = ReturnType<typeof watchConfigChanges>;
type PassResult = Awaited<ReturnType<ReturnType<typeof scheduleRunner>['pass']>>;

function reload(config: FactoryConfig, changes?: Changes) {
  if (!changes?.dirty) return config;
  try {
    if (coreStore(config).read()?.stop?.active) return config;
    const candidate = changes.read();
    if (candidate.id !== config.id || candidate.root !== config.root || !isDeepStrictEqual(candidate.state, config.state) || !candidate.scheduling)
      throw new Error('Project, managed state and scheduling must remain valid for the active scheduler');
    return isDeepStrictEqual(candidate, config) ? config : candidate;
  } catch (error) {
    process.stderr.write(`schedule loop: configuration change rejected; keeping last valid configuration: ${String(error)}\n`);
    return config;
  }
}

function acceptPass(result: PassResult, dryRun: boolean, active: FactoryConfig, accepted?: FactoryConfig) {
  if (dryRun || accepted === active || 'blocked' in result || 'stopped' in result) return accepted;
  retireDisabledSchedules(active);
  acceptConfiguration(active, 'schedule-loop');
  return active;
}

type Reporter = ReturnType<typeof scheduleLoopReporter>;

function passExecutor(runner: ReturnType<typeof scheduleRunner>, dryRun: boolean,
  report: (result: PassResult, active: FactoryConfig) => void, reportFailure?: (active: FactoryConfig) => void) {
  let accepted: FactoryConfig | undefined;
  return async (active: FactoryConfig, observation: Reporter) => {
    let result: PassResult | undefined;
    try {
      result = await runner.pass(active);
      accepted = acceptPass(result, dryRun, active, accepted);
      if (!('blocked' in result || 'stopped' in result)) observation?.succeeded();
      report(result, active);
      return true;
    } catch (error) {
      process.stderr.write(`schedule loop: ${String(error)}\n`);
      if (!result) {
        observation?.failed(error);
        reportFailure?.(active);
      }
      return false;
    }
  };
}

function checkRuntime(runtime: ReturnType<typeof loadedRuntime>) {
  if (!runtime?.activeAtStartup) return;
  const active = activeRuntimeSha(runtime.root);
  if (active && active !== runtime.sha)
    throw new Error(`i247 schedule loop loaded ${runtime.sha}; active runtime is ${active}; exiting for restart`);
}

function usesStableLauncher(runtime: ReturnType<typeof loadedRuntime>) {
  const launcher = process.env.I247_INVOKED_LAUNCHER;
  return Boolean(runtime?.activeAtStartup && launcher && resolve(launcher) === resolve(runtime.root, 'bin/i247'));
}

function requireScheduling(config: FactoryConfig, project: string) {
  if (config.id !== project || !config.scheduling) throw new Error('Schedule loop requires the configured project and scheduling');
}

function tickDelay(started: number, seconds: number, succeeded: boolean) {
  const interval = seconds * millisecondsPerSecond;
  return succeeded ? Math.max(0, interval - (Date.now() - started)) : interval;
}

/** Signals finish the active pass, wake an idle loop, and release its single lock. */
export async function loopSchedules(config: FactoryConfig, project: string, report: (result: PassResult, active: FactoryConfig) => void, tickSeconds = secondsPerMinute, dryRun = false, configPath?: string, reportFailure?: (active: FactoryConfig) => void) {
  requireScheduling(config, project);
  const runtime = loadedRuntime();
  const runner = scheduleRunner(config, project, dryRun, {}, true);
  let changes: Changes | undefined;
  let active = config;
  const execute = passExecutor(runner, dryRun, report, reportFailure);
  let stopped = false;
  let observation: ReturnType<typeof scheduleLoopReporter>;
  let wake: (() => void) | undefined;
  const stop = () => { stopped = true; wake?.(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    observation = dryRun ? undefined : scheduleLoopReporter(config, runtime, usesStableLauncher(runtime));
    if (configPath) changes = watchConfigChanges(configPath, () => wake?.());
    while (!stopped) {
      checkRuntime(runtime);
      const started = Date.now();
      active = reload(active, changes);
      const waitingForChange = !changes?.dirty;
      const succeeded = await execute(active, observation);
      checkRuntime(runtime);
      if (succeeded && waitingForChange && changes?.dirty) continue;
      if (stopped) break;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, tickDelay(started, tickSeconds, succeeded));
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = undefined;
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try { changes?.close(); }
    finally {
      try { observation?.close(); }
      finally { runner.release(); }
    }
  }
}
