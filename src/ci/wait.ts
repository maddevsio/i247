import { millisecondsPerSecond } from '../model/time-units.js';
import { reportTestProgress } from './test-progress.js';
import { commandWaiting } from '../platform/command-progress.js';
import { reportCiFailure } from './step-failure.js';
import { defaultPolicy, type Policy } from '../config/policy.js';
import { ciSnapshot } from './ci.js';

const pollBackoffFactor = 2;

/** Bounded polling; delivery callers own the optional queued/start actions. */
export async function waitForCi(
  config: Parameters<typeof ciSnapshot>[0] & { policy?: Policy }, request: Parameters<typeof ciSnapshot>[1],
  progress: (message: string) => void,
  options: { discover?: boolean; ignoreRun?: number; initial?: ReturnType<typeof ciSnapshot>; intervalMs?: number; timeoutMs?: number; onStarted?: () => void; onRun?: (run: NonNullable<ReturnType<typeof ciSnapshot>['run']>) => void; untilStarted?: boolean; whileQueued?: (snapshot: ReturnType<typeof ciSnapshot>) => Promise<void> } = {},
) {
  const policy = config.policy ?? defaultPolicy;
  const deadline = Date.now() + (options.timeoutMs ?? policy.ciWaitTimeoutMs);
  let interval = options.intervalMs ?? policy.ciWaitInitialMs;
  const observe = (snapshot: ReturnType<typeof ciSnapshot>) => snapshot.run?.id === options.ignoreRun && options.ignoreRun !== undefined
    ? { ...snapshot, status: 'no-run' as const, run: null, jobs: [] } : snapshot;
  let snapshot = observe(options.initial ?? ciSnapshot(config, request));
  let selected = { ...request };
  const reported = new Set<string>();
  let delayedAttempt: number | undefined;
  for (;;) {
    if (notifyStarted(snapshot, options.onStarted, options.untilStarted)) return snapshot;
    reportRun(snapshot, reported, options.onRun);
    reportAttempt(snapshot, progress, reported);
    reportCiFailure(snapshot, progress, reported);
    reportTestProgress(snapshot, progress, reported);
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ...snapshot, status: 'unavailable' as const, reason: 'wait_timeout' };
    if (terminalCandidate(snapshot, progress, options.discover)) return snapshot;
    if (snapshot.run) {
      selected = pinRun(selected, snapshot);
      const queued = reportQueued(snapshot, progress, options.whileQueued);
      if (queued) await queued;
    }
    reportCiWait(snapshot);
    try { await new Promise(resolve => setTimeout(resolve, Math.min(interval, remaining))); }
    finally { commandWaiting(null); }
    if (Date.now() >= deadline) continue;
    interval = options.intervalMs ?? Math.min(interval * pollBackoffFactor, policy.ciWaitMaxMs);
    delayedAttempt = delayedStepAttempt(snapshot, delayedAttempt);
    const next = observe(ciSnapshot(config, selected));
    if (attemptChanged(delayedAttempt, next)) return { ...snapshot, status: 'unavailable' as const, reason: 'required_step_attempt_changed' };
    snapshot = next;
  }
}

function delayedStepAttempt(snapshot: ReturnType<typeof ciSnapshot>, attempt: number | undefined) {
  return attempt ?? (snapshot.reason === 'required_step_evidence_pending' ? snapshot.run?.run_attempt : undefined);
}

function attemptChanged(attempt: number | undefined, snapshot: ReturnType<typeof ciSnapshot>) {
  return attempt !== undefined && snapshot.run !== null && snapshot.run.run_attempt !== attempt;
}

function reportCiWait(snapshot: ReturnType<typeof ciSnapshot>) {
  commandWaiting({ what: snapshot.run ? `CI run ${snapshot.run.id} attempt ${snapshot.run.run_attempt} ${snapshot.run.status}` : 'CI run discovery' });
}

function pinRun(request: Parameters<typeof ciSnapshot>[1], snapshot: ReturnType<typeof ciSnapshot>) {
  return { ...request, allowPreviousBase: true, run: String(snapshot.run!.id),
    ...(snapshot.identity === 'merge-result' ? { merge: { merge: snapshot.tested_sha!, base: snapshot.base_sha! } } : {}) };
}

function terminalCandidate(snapshot: ReturnType<typeof ciSnapshot>, progress: (message: string) => void, discover = false) {
  if (snapshot.status === 'no-run' && !discover) {
    progress('no candidate run for this head; dispatch with ci-dispatch\n');
    return true;
  }
  return snapshot.status !== 'pending' && snapshot.status !== 'no-run';
}

function reportAttempt(snapshot: ReturnType<typeof ciSnapshot>, progress: (message: string) => void, reported: Set<string>) {
  if (!snapshot.run) return;
  const key = `attempt:${snapshot.run.id}:${snapshot.run.run_attempt}`;
  if (reported.has(key)) return;
  reported.add(key);
  progress(`CI run ${snapshot.run.id} · attempt ${snapshot.run.run_attempt} · ${snapshot.run.status}\n`);
}

function reportRun(snapshot: ReturnType<typeof ciSnapshot>, reported: Set<string>, notify?: (run: NonNullable<ReturnType<typeof ciSnapshot>['run']>) => void) {
  if (!snapshot.run) return;
  const key = `run:${snapshot.run.id}`;
  if (reported.has(key)) return;
  reported.add(key);
  notify?.(snapshot.run);
}

function notifyStarted(snapshot: ReturnType<typeof ciSnapshot>, notify?: () => void, untilStarted = false) {
  const started = snapshot.run !== null && (snapshot.jobs.some(job => job.status === 'in_progress' || job.status === 'completed' && job.started_at !== null) || snapshot.status === 'success');
  if (started) notify?.();
  return started && untilStarted;
}

function reportQueued(snapshot: ReturnType<typeof ciSnapshot>, progress: (message: string) => void, action?: (snapshot: ReturnType<typeof ciSnapshot>) => Promise<void>) {
  if (snapshot.run!.status !== 'queued') return;
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(snapshot.run!.created_at)) / millisecondsPerSecond));
  progress(`CI queued ${seconds}s · ${snapshot.run!.html_url}\n`);
  return action?.(snapshot);
}
