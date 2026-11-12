import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

type Count = number | null;
export type DeliveryCounters = { calls: Count; writes: Count; points: Count };
type Phase = { name: string; started: number; counters: DeliveryCounters };
type Reporter = {
  command: string; clock: () => number; counters: () => DeliveryCounters; write: (line: string) => void;
  started: number; initial: DeliveryCounters; phase?: Phase;
};
const reporters = new AsyncLocalStorage<Reporter>();
const unknown = (): DeliveryCounters => ({ calls: null, writes: null, points: null });

function difference(after: Count, before: Count) {
  return after === null || before === null ? 'unknown' : String(after - before);
}

function totals(before: DeliveryCounters, after: DeliveryCounters) {
  return `calls ${difference(after.calls, before.calls)}, writes ${difference(after.writes, before.writes)}, points ${difference(after.points, before.points)}`;
}

function endPhase(reporter: Reporter, failed: boolean) {
  const phase = reporter.phase;
  if (!phase) return;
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

/** Synchronous delivery phases retain a summary even when a guard or side effect fails. */
export function withPhaseProgress<T>(command: string, action: () => T, options: Partial<Pick<Reporter, 'clock' | 'counters' | 'write'>> = {}): T {
  const clock = options.clock ?? (() => performance.now());
  const counters = options.counters ?? unknown;
  const reporter: Reporter = { command, clock, counters, write: options.write ?? (line => { process.stderr.write(line); }), started: clock(), initial: counters() };
  return reporters.run(reporter, () => {
    let failed = true;
    try {
      commandPhase('observe');
      const result = action();
      failed = false;
      return result;
    } finally {
      endPhase(reporter, failed);
      reporter.write(`${reporter.command}: total ${((clock() - reporter.started) / 1000).toFixed(1)}s${failed ? ' failed' : ''}; ${totals(reporter.initial, counters())}\n`);
    }
  });
}
