import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

import { progressReporters as reporters, type DeliveryCounters, type Reporter } from './command-progress-context.ts';
import { stopProgressWaiting } from './command-progress-wait.ts';
export { commandHeartbeat, commandWaiting } from './command-progress-wait.ts';
export type { DeliveryCounters } from './command-progress-context.ts';

type Count = number | null;
const silenced = new AsyncLocalStorage<boolean>();

/** Quiet is invocation scoped, including nested command reporters. */
export function withQuietProgress<T>(quiet: boolean, action: () => T): T {
  return silenced.run(quiet, action);
}

const unknown = (): DeliveryCounters => ({ calls: null, writes: null, points: null });

/** Public trusted startup identity, when known. */
export function progressOwner() { return reporters.getStore()?.owner ?? 'unknown'; }

/** Child processes inherit quiet explicitly because invocation storage is process local. */
export function progressQuiet() { return silenced.getStore() || process.env.I247_QUIET_PROGRESS === '1'; }

function difference(after: Count, before: Count) {
  return after === null || before === null ? 'unknown' : String(after - before);
}

function totals(before: DeliveryCounters, after: DeliveryCounters) {
  return `calls ${difference(after.calls, before.calls)}, writes ${difference(after.writes, before.writes)}, points ${difference(after.points, before.points)}`;
}

function endPhase(reporter: Reporter, failed: boolean) {
  stopProgressWaiting(reporter);
  const phase = reporter.phase;
  if (!phase) return;
  delete reporter.phase;
  reporter.write(`${reporter.command}: ${phase.name} ${((reporter.clock() - phase.started) / 1000).toFixed(1)}s${failed ? ' failed' : ''}; ${totals(phase.counters, reporter.counters())}\n`);
}

/** Starting the next phase closes the preceding one; no payloads or credentials are printed. */
export function commandPhase(name: string) {
  const reporter = reporters.getStore();
  if (!reporter) return;
  endPhase(reporter, false);
  reporter.phase = { name, started: reporter.clock(), counters: reporter.counters() };
  reporter.write(`${reporter.command}: ${name} started\n`);
}

/** Explicit completion permits work between phases without attributing it to the prior phase. */
export function commandPhaseEnd() {
  const reporter = reporters.getStore();
  if (reporter) endPhase(reporter, false);
}

function finish(reporter: Reporter, failed: boolean) {
  endPhase(reporter, failed);
  reporter.write(`${reporter.command}: total ${((reporter.clock() - reporter.started) / 1000).toFixed(1)}s${failed ? ' failed' : ''}; ${totals(reporter.initial, reporter.counters())}\n`);
}

/** Retain the reporter through async waits and release heartbeat timers.
 * Internal dispatch can reuse its CLI invocation; independent nested commands remain isolated. */
export function withPhaseProgress<T>(command: string, action: () => T, options: Partial<Pick<Reporter, 'clock' | 'counters' | 'write' | 'owner'>> & { reuse?: boolean } = {}): T {
  const existing = reporters.getStore();
  if (options.reuse && existing?.command === command) {
    existing.owner = options.owner;
    return action();
  }
  const clock = options.clock ?? (() => performance.now());
  const counters = options.counters ?? unknown;
  const reporter: Reporter = { owner: options.owner, command, clock, counters, write: progressQuiet() ? () => undefined : options.write ?? (line => { process.stderr.write(line); }), started: clock(), initial: counters() };
  return reporters.run(reporter, () => {
    let failed = true;
    let asynchronous = false;
    try {
      commandPhase('observe');
      const result = action();
      if (result instanceof Promise) {
        asynchronous = true;
        return result.then(value => { finish(reporter, false); return value; }, error => { finish(reporter, true); throw error; }) as T;
      }
      failed = false;
      return result;
    } finally {
      if (!asynchronous) finish(reporter, failed);
    }
  });
}
