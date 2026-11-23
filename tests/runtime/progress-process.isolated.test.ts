import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { EventEmitter } from 'node:events';
import * as childProcess from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { progressProcess } from '../../src/runtime/progress-process.ts';
import { progressWait } from '../../src/platform/progress-wait.ts';
import { commandWaiting, withPhaseProgress, withQuietProgress } from '../../src/platform/command-progress.ts';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); process.exitCode = 0; });

it.each([0, null, 'error'])('owns npm heartbeat through completion %s and cleans up', async status => {
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  const child = new EventEmitter();
  vi.mocked(childProcess.spawn).mockReturnValue(child as ReturnType<typeof childProcess.spawn>);
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const pending = progressProcess('npm', ['ci']);
  expect(childProcess.spawn).toHaveBeenCalledWith(process.execPath, [join(dirname(process.execPath), 'npm'), 'ci'], expect.objectContaining({ env: asymmetric.objectContaining({ PATH: asymmetric.stringContaining(dirname(process.execPath)) }) }));
  await vi.advanceTimersByTimeAsync(20000);
  expect(write).toHaveBeenCalledWith(expect.stringContaining('npm: waiting on npm ci; waited 20.0s'));
  if (status === 'error') {
    const failure = new Error('spawn');
    child.emit('error', failure);
    await expect(pending).rejects.toBe(failure);
  } else {
    child.emit('exit', status);
    await expect(pending).resolves.toBe(status ?? 1);
  }
  expect(vi.getTimerCount()).toBe(0);
});

it('forwards the subprocess entry arguments and exit status', async () => {
  const argv = process.argv;
  const child = new EventEmitter();
  vi.mocked(childProcess.spawn).mockReturnValue(child as ReturnType<typeof childProcess.spawn>);
  try {
    process.argv = ['node', 'main', 'npm', 'ci'];
    const pending = import('../../src/runtime/progress-process-main.ts');
    await vi.waitFor(() => { expect(child.listenerCount('exit')).toBe(1); });
    child.emit('exit', 1);
    await pending;
    expect(process.exitCode).toBe(1);
  } finally { process.argv = argv; }
});

it('splits synchronous retry-after waits at heartbeat boundaries and cleans up after failure', () => {
  vi.useFakeTimers();
  let now = 0;
  const write = vi.fn();
  const sleep = vi.spyOn(Atomics, 'wait').mockImplementation((_a, _b, _c, delay) => { now += delay!; return 'timed-out'; });
  withPhaseProgress('github', () => progressWait(25000, 'GitHub retry-after 25s'), { write, clock: () => now });
  expect(sleep.mock.calls.map(call => call[3])).toEqual([10000, 10000, 5000]);
  expect(write).toHaveBeenCalledWith(expect.stringContaining('waited 20.0s'));
  sleep.mockImplementation(() => { throw new Error('interrupted'); });
  expect(() => withPhaseProgress('github', () => progressWait(1, 'backoff'), { write })).toThrow('interrupted');
  expect(vi.getTimerCount()).toBe(0);
});

it('suppresses nested progress for flags and bootstrap environment, and restores reporting', () => {
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const execute = () => withPhaseProgress('outer', () => withPhaseProgress('inner', () => { commandWaiting({ what: 'npm' }); return 'same'; }));
  expect(withQuietProgress(true, execute)).toBe('same');
  vi.stubEnv('I247_QUIET_PROGRESS', '1');
  expect(execute()).toBe('same');
  expect(write).not.toHaveBeenCalled();
  vi.stubEnv('I247_QUIET_PROGRESS', '0');
  execute();
  expect(write).toHaveBeenCalledWith(expect.stringContaining('outer: total'));
});
