import { afterEach, expect, test, vi } from 'vitest';
import { runCli } from '../src/cli.ts';
import { commandWaiting } from '../src/command-progress.ts';
import * as ci from '../src/cli-ci.ts';
import * as read from '../src/cli-read.ts';
import { performance } from 'node:perf_hooks';
import * as queue from '../src/cli-delivery-queue.ts';
import * as runtime from '../src/cli-runtime.ts';
import * as admission from '../src/cli-admission.ts';
import * as throttle from '../src/throttle-command.ts';

vi.mock('../src/cli-ci.ts', () => ({ showCliCi: vi.fn(), dispatchCliCi: vi.fn() }));
vi.mock('../src/cli-read.ts', () => ({ showBoard: vi.fn(), showHandover: vi.fn(), showBriefing: vi.fn(), showCommandHelp: vi.fn() }));
vi.mock('../src/cli-delivery-queue.ts', () => ({ deliverCliQueue: vi.fn() }));
vi.mock('../src/cli-runtime.ts', () => ({ runCliRuntime: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test.each([
  ['board', read.showBoard], ['handover', read.showHandover], ['deliver-queue', queue.deliverCliQueue],
  ['ci-status', ci.showCliCi], ['ci-dispatch', ci.dispatchCliCi], ['harness-update', runtime.runCliRuntime],
] as const)('routes %s through elapsed phases and slow wait heartbeats without changing JSON', async (command, handler) => {
  vi.useFakeTimers();
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
  vi.spyOn(admission, 'admitCliWriter').mockImplementation(() => undefined);
  vi.spyOn(admission, 'validateCliSelectors').mockImplementation(() => undefined);
  vi.spyOn(throttle, 'withThrottleCommand').mockImplementation((_context, operation) => operation());
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.fn();
  vi.mocked(handler).mockImplementation(async context => {
    commandWaiting({ what: 'controlled slow dependency' });
    vi.advanceTimersByTime(20000);
    context.output({ unchanged: true }, () => 'same\n');
  });
  await runCli([command, '--format', 'json'], stdout);
  expect(stdout).toHaveBeenLastCalledWith('{\n  "unchanged": true\n}\n');
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining('waited 20.0s'));
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining(`${command}: total 20.0s`));
  stderr.mockClear();
  await runCli([command, '--quiet', '--format', 'json'], stdout);
  expect(stderr).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
