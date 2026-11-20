import { afterEach, expect, it, vi } from 'vitest';
import { commandHeartbeat, commandPhase, commandWaiting, withPhaseProgress } from '../../src/platform/command-progress.js';

afterEach(() => { vi.useRealTimers(); });

it('reports wait owner and age, emits heartbeats and clears them when the phase ends', () => {
  vi.useFakeTimers();
  let now = 0;
  const write = vi.fn<(message: string) => void>();
  withPhaseProgress('worker', () => {
    commandWaiting({ what: 'writer lock', owner: 'reviewer-8', ageMs: 3000 });
    expect(write).toHaveBeenLastCalledWith('worker: waiting on writer lock; owner reviewer-8; age 3.0s; waited 0.0s\n');
    now = 10000;
    vi.advanceTimersByTime(10000);
    expect(write).toHaveBeenLastCalledWith('worker: waiting on writer lock; owner reviewer-8; age 13.0s; waited 10.0s\n');
    now = 12000;
    commandHeartbeat();
    expect(write).toHaveBeenLastCalledWith('worker: waiting on writer lock; owner reviewer-8; age 15.0s; waited 12.0s\n');
    commandPhase('resume');
    commandHeartbeat();
    expect(vi.getTimerCount()).toBe(0);
  }, { clock: () => now, write });
  expect(write.mock.calls.at(-1)![0]).toMatch(/^worker: total 12.0s;/);
});

it('replaces waits, permits explicit resume and leaves outside calls inert', () => {
  vi.useFakeTimers();
  const write = vi.fn<(message: string) => void>();
  commandWaiting({ what: 'outside' }); commandHeartbeat();
  withPhaseProgress('worker', () => {
    commandHeartbeat();
    commandWaiting({ what: 'CI run 42' });
    commandWaiting({ what: 'npm' });
    expect(vi.getTimerCount()).toBe(1);
    commandWaiting(null);
    expect(vi.getTimerCount()).toBe(0);
    commandWaiting({ what: 'GitHub retry-after' });
    commandPhase('retry');
    expect(vi.getTimerCount()).toBe(0);
  }, { clock: () => 0, write });
  expect(write.mock.calls.map(call => call[0])).toContain('worker: waiting on npm; waited 0.0s\n');
});

it.each([false, true])('retains asynchronous waits and cleans up on rejection=%s', async reject => {
  vi.useFakeTimers();
  let now = 0;
  const write = vi.fn<(message: string) => void>();
  let settle: (value: string) => void;
  let fail: (error: Error) => void;
  const pending = new Promise<string>((resolve, rejection) => { settle = resolve; fail = rejection; });
  const result = withPhaseProgress('ci', async () => {
    commandWaiting({ what: 'run 42' });
    return await pending;
  }, { clock: () => now, write });
  expect(write.mock.calls.some(call => call[0].includes('total'))).toBe(false);
  now = 20000; vi.advanceTimersByTime(20000);
  expect(write).toHaveBeenLastCalledWith('ci: waiting on run 42; waited 20.0s\n');
  if (reject) {
    const error = new Error('Failed');
    fail!(error);
    await expect(result).rejects.toBe(error);
  } else {
    settle!('done');
    await expect(result).resolves.toBe('done');
  }
  expect(write.mock.calls.at(-1)![0]).toContain(`ci: total 20.0s${reject ? ' failed' : ''};`);
  expect(vi.getTimerCount()).toBe(0);
  const count = write.mock.calls.length;
  vi.advanceTimersByTime(30000);
  expect(write).toHaveBeenCalledTimes(count);
});
