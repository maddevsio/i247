import { coreStore } from '../config/state/core-store.js';
import { registerGuard } from '../state/state-guards.js';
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

/** Signals finish the active pass, wake an idle loop, and release its single lock. */
export async function loopSchedules(config: FactoryConfig, project: string, report: (result: Awaited<ReturnType<ReturnType<typeof scheduleRunner>['pass']>>) => void, tickSeconds = 60, dryRun = false) {
  if (config.id !== project || !config.scheduling) throw new Error('Schedule loop requires the configured project and scheduling');
  const ownership = schedulerOwnership(config, true, dryRun);
  if (ownership.kind === 'reused') return reusedScheduler(config, ownership);
  const runner = scheduleRunner(config, project, dryRun, {}, ownership);
  let stopped = false;
  let wake: (() => void) | undefined;
  const stop = () => { stopped = true; wake?.(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    if (!dryRun) {
      if (coreStore(config).read()) registerGuard(config, 'schedule-loop', String(process.pid), 'Actual schedule loop startup');
      acceptConfiguration(config, 'schedule-loop');
    }
    while (!stopped) {
      const started = Date.now();
      let failed = false;
      try { report(await runner.pass()); }
      catch (error) { failed = true; process.stderr.write(`schedule loop: ${String(error)}\n`); }
      if (stopped) break;
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, failed ? tickSeconds * 1000 : Math.max(0, tickSeconds * 1000 - (Date.now() - started)));
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = undefined;
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    runner.release();
  }
}
