import * as childProcess from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { waitForCi } from '../src/ci-wait.js';
import { runCli } from '../src/cli.js';
import { configuration, nativeCiEvidence, candidateSha } from './fixture.js';
import { startupContext } from '../src/bootstrap.js';
import { renderBriefing } from '../src/output/briefing.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const { run, jobs } = nativeCiEvidence();
function github(status: string, conclusion: string | null) {
  vi.mocked(childProcess.spawnSync).mockImplementation((_cmd, args) => {
    const path = (args as string[]).at(-1)!;
    const current = { ...run, status, conclusion };
    const payload = path.includes('/workflows/') ? { total_count: 1, workflow_runs: [current] }
      : path.includes('/jobs?') ? { total_count: jobs.length, jobs: jobs.map(job => ({ ...job, status, conclusion })) } : current;
    return { status: 0, stdout: JSON.stringify(payload) } as ReturnType<typeof childProcess.spawnSync>;
  });
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.resetAllMocks(); process.exitCode = undefined; });

it.each(['success', 'failure', 'cancelled'])('waits through discovery, queue and running to %s with pinned exact run', async conclusion => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(run.created_at));
  vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) } as ReturnType<typeof childProcess.spawnSync>);
  github('queued', null);
  const progress = vi.fn();
  const waiting = waitForCi(configuration(), { project: 'sample', sha: candidateSha }, progress);
  await vi.advanceTimersByTimeAsync(1000);
  expect(progress).toHaveBeenCalledWith(expect.stringContaining('CI queued 1s'));
  github('in_progress', null);
  await vi.advanceTimersByTimeAsync(2000);
  github('completed', conclusion);
  await vi.advanceTimersByTimeAsync(4000);
  expect(await waiting).toMatchObject({ status: conclusion, candidate_sha: candidateSha, run: { id: run.id } });
  const paths = vi.mocked(childProcess.spawnSync).mock.calls.map(call => (call[1] as string[]).at(-1));
  expect(paths.filter(path => path!.includes('/workflows/'))).toHaveLength(2);
});

it.each(['queued', 'no-run'])('bounds %s waits to 30 minutes with capped backoff and timeout evidence', async state => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(run.created_at));
  if (state === 'queued') github('queued', null);
  else vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ total_count: 0, workflow_runs: [] }) } as ReturnType<typeof childProcess.spawnSync>);
  const write = vi.fn();
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const waiting = runCli(['--config', 'examples/factory.yaml', '--project', 'sample', '--format', 'json', 'ci-status', '--sha', candidateSha, '--wait'], write);
  await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
  await waiting;
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'unavailable', reason: 'wait_timeout', brief: { diagnostic: expect.stringContaining('wait_timeout') } });
  expect(process.exitCode).toBe(2);
  expect(Date.now()).toBe(Date.parse(run.created_at) + 1800000);
  expect(vi.mocked(childProcess.spawnSync).mock.calls.length).toBeLessThan(200);
});

it.each(['success', 'failure', 'cancelled', 'unavailable', 'stale'])('prints normal CLI result and exit status for terminal %s', async status => {
  github('completed', status);
  if (status === 'unavailable') vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof childProcess.spawnSync>);
  if (status === 'stale') vi.mocked(childProcess.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ ...run, id: 99 }) } as ReturnType<typeof childProcess.spawnSync>);
  const write = vi.fn();
  await runCli(['--config', 'examples/factory.yaml', '--project', 'sample', 'ci-status', '--sha', candidateSha, '--run', '42', '--wait'], write);
  expect(write.mock.calls[0][0]).toContain(`CI ${status}`);
  expect(process.exitCode).toBe(status === 'success' ? undefined : 2);
});

it('refuses waiting for unrelated commands and advertises the worker chain and coordinator action rule', () => {
  expect(() => runCli(['--wait', 'help'], vi.fn())).toThrow('--wait requires');
  for (const role of ['implementer', 'coordinator']) {
    const source = startupContext(configuration(), role, 'sample');
    for (const output of [source, renderBriefing(source)]) {
      expect(output).toContain('WAIT=1');
      expect(output).toContain('on success publish task-result immediately');
      if (role === 'coordinator') {
        expect(output).toContain('Act immediately on start and every event/tick');
        expect(output).toContain('Yield only when nothing is actionable');
      }
    }
  }
});
