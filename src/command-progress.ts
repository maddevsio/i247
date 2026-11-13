import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

type Count = number | null;
export type DeliveryCounters = { calls: Count; writes: Count; points: Count };
type Phase = { name: string; started: number; counters: DeliveryCounters };
type Wait = { what: string; owner?: string; ageMs?: number };
type Waiting = Wait & { started: number; timer: ReturnType<typeof setInterval> };
const silenced = new AsyncLocalStorage<boolean>();

/** Quiet is invocation scoped, including nested command reporters. */
export function withQuietProgress<T>(quiet: boolean, action: () => T): T {
  return silenced.run(quiet, action);
}

type Reporter = {
  owner?: string; command: string; clock: () => number; counters: () => DeliveryCounters; write: (line: string) => void;
  started: number; initial: DeliveryCounters; phase?: Phase; waiting?: Waiting;
};
const reporters = new AsyncLocalStorage<Reporter>();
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
  stopWaiting(reporter);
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

function stopWaiting(reporter: Reporter) {
  if (!reporter.waiting) return;
  clearInterval(reporter.waiting.timer);
  delete reporter.waiting;
}

function heartbeat(reporter: Reporter) {
  const wait = reporter.waiting;
  if (!wait) return;
  const elapsed = reporter.clock() - wait.started;
  const owner = wait.owner === undefined ? '' : `; owner ${wait.owner}`;
  const age = wait.ageMs === undefined ? '' : `; age ${((wait.ageMs + elapsed) / 1000).toFixed(1)}s`;
  reporter.write(`${reporter.command}: waiting on ${wait.what}${owner}${age}; waited ${(elapsed / 1000).toFixed(1)}s\n`);
}

/** For synchronous polling boundaries; async waits also emit automatically every ten seconds. */
export function commandHeartbeat() {
  const reporter = reporters.getStore();
  if (reporter) heartbeat(reporter);
}

/** Callers supply public wait metadata, never credentials or raw subprocess errors. */
export function commandWaiting(wait: Wait | null) {
  const reporter = reporters.getStore();
  if (!reporter) return;
  stopWaiting(reporter);
  if (!wait) return;
  const timer = setInterval(() => { heartbeat(reporter); }, 10000);
  timer.unref();
  reporter.waiting = { ...wait, started: reporter.clock(), timer };
  heartbeat(reporter);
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
