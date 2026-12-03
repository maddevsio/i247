import { performance } from 'node:perf_hooks';
import { afterEach, expect, it, vi } from 'vitest';
import { runTaskVerb } from '../../src/task/task-verbs.ts';
import { commandWaiting } from '../../src/platform/command-progress.ts';
import * as context from '../../src/task/task-verb-context.ts';
import { configuration } from '../fixtures/fixture.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
vi.mock('../../src/task/task-verb-context.ts', () => ({ observeVerb: vi.fn() }));

it.each([
  ['deliver', { pr: 17 }], ['task-impl', { pr: 17, summary: 'Result' }],
  ['review', { pr: 17, verdict: 'approve', notes: 'Evidence' }],
  ['decide', { pr: 17, verdict: 'accept', notes: 'Evidence' }],
  ['task-assign', { targetRole: 'implementer', targetSession: 'worker' }],
])('keeps %s observation visible during a slow blocker and cleans up on failure', (command, fields) => {
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const failure = new Error('controlled unavailable observation');
  vi.mocked(context.observeVerb).mockImplementation(() => {
    commandWaiting({ what: 'GitHub retry-after', owner: 'public actor', ageMs: 1000 });
    vi.advanceTimersByTime(20000);
    throw failure;
  });
  expect(() => runTaskVerb(configuration(), { role: 'implementer', sessionId: 'worker' }, { command, ...fields, projectId: 'example', issue: 8 })).toThrow(failure);
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`${command}: waiting on GitHub retry-after; owner public actor; age 21.0s; waited 20.0s`));
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`${command}: total 20.0s failed`));
  expect(vi.getTimerCount()).toBe(0);
});
