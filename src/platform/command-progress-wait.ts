import { progressReporters as reporters, type Reporter, type Wait } from './command-progress-context.ts';

export function stopProgressWaiting(reporter: Reporter) {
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
  stopProgressWaiting(reporter);
  if (!wait) return;
  const timer = setInterval(() => { heartbeat(reporter); }, 10000);
  timer.unref();
  reporter.waiting = { ...wait, started: reporter.clock(), timer };
  heartbeat(reporter);
}

