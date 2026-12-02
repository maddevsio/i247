import { queuedCiEvidence } from '../fixtures/ci-evidence.js';
import * as ci from '../../src/ci/ci.js';
import * as childProcess from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { waitForCi } from '../../src/ci/wait.js';
import { runCli } from '../../src/cli/cli.js';
import { scopedConfigFile, configuration, nativeCiEvidence, candidateSha } from '../fixtures/fixture.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { renderBriefingDetails as renderBriefing } from '../../src/bootstrap/render-briefing.js';

// Timing scenarios own their policy instead of inheriting operational tuning.
const fixtureFile = scopedConfigFile();
const waitSettings = { waitInitialMs: 15000, waitMaxMs: 60000, waitTimeoutMs: 1800000 };
function waitConfig() {
  const config = configuration();
  Object.assign(config.ci, waitSettings);
  return config;
}
writeFileSync(fixtureFile.path, JSON.stringify(waitConfig()));

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const { run, jobs } = nativeCiEvidence();
function github(status: string, conclusion: string | null) {
  vi.mocked(childProcess.spawnSync).mockImplementation((_cmd, args) => {
    const path = (args as string[]).filter(value => value !== '--include').at(-1)!;
    const current = { ...run, status, conclusion };
    let payload;
    if (path.includes('/workflows/')) payload = { total_count: 1, workflow_runs: [current] };
    else if (path.includes('/jobs?')) payload = { total_count: jobs.length, jobs: jobs.map(job => ({ ...job, status, conclusion })) };
    else payload = current;
    return { status: 0, stdout: JSON.stringify(payload) } as ReturnType<typeof childProcess.spawnSync>;
  });
}
function startQueuedRun() {
  vi.useFakeTimers().setSystemTime(new Date(run.created_at));
  github('queued', null);
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.resetAllMocks(); process.exitCode = undefined; });

it.each(['success', 'failure', 'cancelled'])('waits through discovery, queue and running to %s with pinned exact run', async conclusion => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(run.created_at));
  vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) } as ReturnType<typeof childProcess.spawnSync>);
  vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) } as ReturnType<typeof childProcess.spawnSync>);
  github('queued', null);
  const progress = vi.fn<(message: string) => void>();
  const waiting = waitForCi(waitConfig(), { project: 'example', sha: candidateSha }, progress, { discover: true });
  await vi.advanceTimersByTimeAsync(15000);
  expect(progress).toHaveBeenCalledWith(expect.stringContaining('CI queued 15s'));
  github('in_progress', null);
  await vi.advanceTimersByTimeAsync(30000);
  github('completed', conclusion);
  await vi.advanceTimersByTimeAsync(60000);
  expect(await waiting).toMatchObject({ status: conclusion, candidate_sha: candidateSha, run: { id: run.id } });
  const paths = vi.mocked(childProcess.spawnSync).mock.calls.map(call => (call[1] as string[]).filter(value => value !== '--include').at(-1));
  expect(paths.filter(path => path!.includes('/workflows/'))).toHaveLength(3);
});

it('bounds queued waits to 30 minutes with capped backoff and timeout evidence', async () => {
  startQueuedRun();
  const delays = vi.spyOn(globalThis, 'setTimeout');
  const write = vi.fn<(text: string) => void>();
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const waiting = runCli(['--config', fixtureFile.path, '--format', 'json', 'ci-status', '--sha', candidateSha, '--wait'], write);
  await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
  await waiting;
  const result: unknown = JSON.parse(write.mock.calls[0][0]);
  expect(result).toMatchObject({ status: 'unavailable', reason: 'wait_timeout' });
  expect(result).toHaveProperty('brief.diagnostic', expect.stringContaining('wait_timeout'));
  expect(process.exitCode).toBe(2);
  expect(Date.now()).toBe(Date.parse(run.created_at) + 1800000);
  const intervals = delays.mock.calls.map(call => call[1]);
  expect(intervals.slice(0, 4)).toEqual([15000, 30000, 60000, 60000]);
  expect(intervals.every(interval => interval! <= 60000)).toBe(true);
  expect(vi.mocked(childProcess.spawnSync).mock.calls.length).toBeLessThan(200);
});

it.each(['success', 'failure', 'cancelled', 'unavailable', 'stale'])('prints normal CLI result and exit status for terminal %s', async status => {
  github('completed', status);
  if (status === 'unavailable') vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof childProcess.spawnSync>);
  if (status === 'stale') vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ ...run, id: 99 }) } as ReturnType<typeof childProcess.spawnSync>);
  const write = vi.fn<(text: string) => void>();
  await runCli(['--config', fixtureFile.path, 'ci-status', '--sha', candidateSha, '--run', '42', '--wait'], write);
  expect(write.mock.calls[0][0]).toContain(`CI ${status}`);
  expect(process.exitCode).toBe(status === 'success' ? undefined : 2);
});

it('refuses waiting for unrelated commands and advertises the worker chain and coordinator action rule', () => {
  expect(() => runCli(['--wait', 'help'], vi.fn())).toThrow('--wait requires');
  for (const role of ['implementer', 'coordinator']) {
    const source = startupContext(configuration(), role, 'example');
    for (const output of [source, renderBriefing(source)]) {
      expect(output).toContain('--wait');
      if (role === 'implementer') expect(output).toContain('dispatch once if suggested, then yield while CI is pending');
      else expect(output).not.toContain('dispatch once if suggested, then yield while CI is pending');
      if (role === 'coordinator') {
        expect(output).toContain('Act on actionable events using only your permitted assignment and workflow commands');
        expect(output).toContain('Yield only when nothing is actionable');
      }
    }
  }
});

it.each([false, true])('reports queued progress and failure with quiet=%s when WAIT hits the rate limit', async quiet => {
  startQueuedRun();
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const waiting = runCli(['--config', fixtureFile.path, 'ci-status', '--sha', candidateSha, '--wait', ...(quiet ? ['--quiet'] : [])], vi.fn());
  vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 1, stderr: 'gh: API rate limit exceeded (HTTP 403)' } as ReturnType<typeof childProcess.spawnSync>);
  if (quiet) expect(stderr).not.toHaveBeenCalled();
  else expect(stderr).toHaveBeenCalledWith(expect.stringContaining('CI queued'));
  const refusal = expect(waiting).rejects.toThrow('GitHub rate limit: unknown left, resets unknown');
  await vi.advanceTimersByTimeAsync(15000);
  await refusal;
  if (quiet) expect(stderr).not.toHaveBeenCalled();
  else {
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('CI run 42 attempt 1 queued'));
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('failed'));
  }
});

it.each([
  { timeoutMs: 250, slow: false, expected: [100, 200] },
  { timeoutMs: 50, slow: true, expected: [] },
  { timeoutMs: 150, slow: true, expected: [100] },
])('respects interval and deadline with timeout $timeoutMs and slow observation $slow', async ({ timeoutMs, slow, expected }) => {
  vi.useFakeTimers();
  const start = Date.parse(run.created_at); vi.setSystemTime(start);
  const evidence = nativeCiEvidence();
  const observations: number[] = [];
  vi.spyOn(ci, 'ciSnapshot').mockImplementation(() => {
    observations.push(Date.now() - start);
    if (slow) { vi.setSystemTime(start + 300); return evidence; }
    return { ...evidence, status: 'pending' };
  });
  const waiting = waitForCi(waitConfig(), { project: 'example', sha: candidateSha }, vi.fn(), {
    initial: { ...evidence, status: 'pending' }, intervalMs: 100, timeoutMs,
  });
  await vi.advanceTimersByTimeAsync(timeoutMs);
  expect(await waiting).toMatchObject({ status: 'unavailable', reason: 'wait_timeout' });
  expect(observations).toEqual(expected);
});

it('uses resolved project CI wait policy and controlled clock for initial delay, cap and deadline', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(run.created_at));
  const config = parseConfig({ ...configuration(), ci: { waitInitialMs: 2, waitMaxMs: 3, waitTimeoutMs: 10 } });
  github('queued', null);
  const delays = vi.spyOn(globalThis, 'setTimeout');
  const waiting = waitForCi(config, { project: 'example', sha: candidateSha }, vi.fn());
  await vi.advanceTimersByTimeAsync(10);
  expect(await waiting).toMatchObject({ reason: 'wait_timeout' });
  expect(delays.mock.calls.map(call => call[1])).toEqual([2, 3, 3, 2]);
});

it.each([false, true])('resolves configured CI settings or defaults without a project selector (configured=%s)', async configured => {
  startQueuedRun();
  const factory = configuration();
  const config = { ciSource: factory.githubReadiness!.ciSource,
    ...(configured ? { ci: { ...factory.ci, waitInitialMs: 1 } } : {}) };
  const delays = vi.spyOn(globalThis, 'setTimeout');
  const waiting = waitForCi(config, { sha: candidateSha }, vi.fn());
  github('completed', 'success');
  await vi.advanceTimersByTimeAsync(configured ? 1 : 15000);
  expect(await waiting).toMatchObject({ status: 'success' });
  expect(delays.mock.calls[0][1]).toBe(configured ? 1 : 15000);
});

it('exits an undispatched CLI wait with one dispatch hint and no polling', async () => {
  vi.useFakeTimers();
  vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) } as ReturnType<typeof childProcess.spawnSync>);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const write = vi.fn<(text: string) => void>();
  await runCli(['--config', fixtureFile.path, 'ci-status', '--sha', candidateSha, '--wait'], write);
  expect(write.mock.calls[0][0]).toContain('CI no-run');
  expect(stderr.mock.calls.filter(([message]) => String(message).includes('no candidate run for this head; dispatch with ci-dispatch'))).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(process.exitCode).toBe(2);
});

it('reports each observed attempt once when the same run is rerun', async () => {
  vi.useFakeTimers();
  const evidence = nativeCiEvidence();
  const initial = { ...evidence, status: 'pending' as const, run: { ...evidence.run, status: 'in_progress', run_attempt: 1 } };
  const snapshot = vi.spyOn(ci, 'ciSnapshot').mockReturnValue(initial);
  const progress = vi.fn<(message: string) => void>();
  const waiting = waitForCi(waitConfig(), { project: 'example', sha: candidateSha }, progress, { intervalMs: 10 });
  await vi.advanceTimersByTimeAsync(10);
  const rerun = { ...initial, run: { ...initial.run, run_attempt: 2 } };
  snapshot.mockReturnValue(rerun);
  await vi.advanceTimersByTimeAsync(20);
  snapshot.mockReturnValue({ ...evidence, run: { ...evidence.run, run_attempt: 2 } });
  await vi.advanceTimersByTimeAsync(10);
  expect(await waiting).toMatchObject({ status: 'success', run: { run_attempt: 2 } });
  expect(progress.mock.calls.filter(([message]) => message.includes('attempt 1'))).toHaveLength(1);
  expect(progress.mock.calls.filter(([message]) => message.includes('attempt 2'))).toEqual([[`CI run 42 · attempt 2 · in_progress\n`]]);
});

it('shows attempt 2 after a failed first attempt in ordinary status output', async () => {
  const evidence = nativeCiEvidence();
  const snapshot = vi.spyOn(ci, 'ciSnapshot').mockReturnValue({ ...evidence, status: 'failure', run: { ...evidence.run, conclusion: 'failure' } });
  const write = vi.fn<(text: string) => void>();
  const args = ['--config', fixtureFile.path, 'ci-status', '--sha', candidateSha];
  await runCli(args, write);
  expect(write.mock.calls[0][0]).toContain('attempt 1');
  snapshot.mockReturnValue({ ...evidence, status: 'pending', run: { ...evidence.run, run_attempt: 2, status: 'in_progress' } });
  write.mockClear();
  await runCli(['--config', fixtureFile.path, 'ci-status', '--sha', candidateSha], write);
  expect(write.mock.calls[0][0]).toContain('attempt 2');
});

it.each(['failure', 'cancelled', 'success'] as const)('observes queued directly to completed %s before returning', async status => {
  vi.useFakeTimers();
  const evidence = nativeCiEvidence();
  const initial = queuedCiEvidence();
  const completed = { ...evidence, status, run: { ...evidence.run, status: 'completed', conclusion: status },
    jobs: evidence.jobs.map(job => ({ ...job, status: 'completed', conclusion: status, started_at: status === 'failure' ? job.started_at : null })) };
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue(completed);
  const retry = vi.fn();
  const waiting = waitForCi(waitConfig(), { project: 'example', sha: candidateSha }, vi.fn(), { initial, intervalMs: 10, onStarted: retry });
  expect(retry).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10);
  expect(await waiting).toMatchObject({ status });
  expect(retry).toHaveBeenCalledTimes(status === 'cancelled' ? 0 : 1);
});
