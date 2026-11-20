import { millisecondsPerSecond, secondsPerMinute } from '../model/time-units.js';
import { isDeepStrictEqual } from 'node:util';
import { watchConfigChanges } from '../config/config-file.js';
import { coreStore } from '../config/state/core-store.js';
import { acceptConfiguration, desiredRevision } from '../config/state/config-adoption.js';
import type { FactoryConfig } from '../config/config.js';
import { scheduleRunner } from './schedule-run.js';
import { schedulerOwnership } from './schedule-ownership.js';

/** A global consumer receipt is not bound to the verified surviving process instance. */
function reusedScheduler(config: FactoryConfig, ownership: Extract<ReturnType<typeof schedulerOwnership>, { kind: 'reused' }>) {
  const recorded = coreStore(config).read()?.configuration.accepted['schedule-loop'] ?? null;
  const desired = desiredRevision(config);
  return { status: 'reused' as const, pid: ownership.pid,
    processIdentity: { instance: ownership.instance, installation: ownership.installation, backend: ownership.backend, verified: true as const },
    configuration: { recordedLoopAcceptedRevision: recorded, desiredRevision: desired, acceptanceBinding: 'unbound' as const,
      adoption: recorded !== null && recorded !== desired ? 'pending' as const : 'unknown' as const, consumption: 'unknown' as const } };
}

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
  acceptConfiguration(active, 'schedule-loop');
  return active;
}

/** Signals finish the active pass, wake an idle loop, and release its single lock. */
export async function loopSchedules(config: FactoryConfig, project: string, report: (result: PassResult) => void, tickSeconds = secondsPerMinute, dryRun = false, configPath?: string) {
  if (config.id !== project || !config.scheduling) throw new Error('Schedule loop requires the configured project and scheduling');
  const ownership = schedulerOwnership(config, true, dryRun);
  if (ownership.kind === 'reused') return reusedScheduler(config, ownership);
  const runner = scheduleRunner(config, project, dryRun, {}, ownership);
  let changes: Changes | undefined;
  let active = config;
  let accepted: FactoryConfig | undefined;
  let stopped = false;
  let wake: (() => void) | undefined;
  const stop = () => { stopped = true; wake?.(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    if (configPath) changes = watchConfigChanges(configPath, () => wake?.());
    while (!stopped) {
      const started = Date.now();
      let failed = false;
      active = reload(active, changes);
      const waitingForChange = !changes?.dirty;
      try {
        const result = await runner.pass(active);
        accepted = acceptPass(result, dryRun, active, accepted);
        report(result);
        if (waitingForChange && changes?.dirty) continue;
      }
      catch (error) { failed = true; process.stderr.write(`schedule loop: ${String(error)}\n`); }
      if (stopped) break;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, failed ? tickSeconds * millisecondsPerSecond : Math.max(0, tickSeconds * millisecondsPerSecond - (Date.now() - started)));
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = undefined;
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    changes?.close();
    runner.release();
  }
}
