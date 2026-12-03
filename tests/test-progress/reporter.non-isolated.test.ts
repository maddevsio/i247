import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import type { TestCase, TestModule, TestSpecification } from 'vitest/node';
import TestProgress from '../../src/test-progress/reporter.js';
import { CheckOutput } from '../../src/test-progress/check-output.js';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it.each(['SIGINT', 'SIGTERM'] as const)('retains running files on %s and cleans up heartbeat exactly once', async signal => {
  vi.useFakeTimers();
  const publish = vi.spyOn(CheckOutput.prototype, 'publish').mockResolvedValue();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const reporter = TestProgress();
  reporter.onTestRunStart!([{}, {}] as TestSpecification[]);
  const module = { relativeModuleId: 'tests/slow.test.ts', state: () => 'passed', diagnostic: () => ({ duration: 123 }) } as TestModule;
  reporter.onTestModuleQueued!(module);
  for (const state of ['passed', 'failed', 'skipped']) reporter.onTestCaseResult!({ result: () => ({ state }) } as TestCase);
  await vi.advanceTimersByTimeAsync(15000);
  expect(publish).toHaveBeenLastCalledWith(expect.stringContaining('tests/slow.test.ts (15s)'), [], false);
  reporter.onTestModuleEnd!(module);
  expect(publish).toHaveBeenLastCalledWith(expect.stringContaining('files 1/2, tests 1 passed, 1 failed'), [{ file: 'tests/slow.test.ts', state: 'passed', duration_ms: 123 }], false);
  reporter.onTestModuleQueued!({ relativeModuleId: 'tests/hung.test.ts' } as TestModule);
  const terminate = vi.spyOn(process, 'kill').mockReturnValue(true);
  // Preserve the IPC listener count used by the Vitest worker.
  vi.spyOn(process, 'listenerCount').mockImplementation(event =>
    event === signal ? 0 : EventEmitter.prototype.listenerCount.call(process, event));
  process.listeners(signal).at(-1)!(signal);
  expect(terminate).toHaveBeenCalledWith(process.pid, signal);
  expect(publish).toHaveBeenLastCalledWith(expect.stringContaining('interrupted · running: tests/hung.test.ts (0s)'), expect.any(Array), true);
  const count = publish.mock.calls.length;
  await reporter.onTestRunEnd!([], [], 'interrupted');
  await vi.advanceTimersByTimeAsync(30000);
  expect(publish).toHaveBeenCalledTimes(count);
});

it('finishes an empty failed run with a final line', async () => {
  const publish = vi.spyOn(CheckOutput.prototype, 'publish').mockResolvedValue();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const reporter = TestProgress();
  reporter.onTestRunStart!([]);
  await reporter.onTestRunEnd!([], [], 'failed');
  expect(publish).toHaveBeenLastCalledWith(expect.stringContaining('failed · running: none'), [], true);
});

it('preserves an existing signal handler', () => {
  vi.spyOn(CheckOutput.prototype, 'publish').mockResolvedValue();
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const terminate = vi.spyOn(process, 'kill').mockReturnValue(true);
  const listener = vi.fn();
  process.on('SIGTERM', listener);
  const reporter = TestProgress();
  reporter.onTestRunStart!([]);
  process.listeners('SIGTERM').at(-1)!('SIGTERM');
  listener();
  process.removeListener('SIGTERM', listener);
  expect(listener).toHaveBeenCalledOnce();
  expect(terminate).not.toHaveBeenCalled();
});


it('completes synchronously even when the publisher has an unsettled request', () => {
  vi.spyOn(CheckOutput.prototype, 'publish').mockImplementation(() => new Promise(() => {}));
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const reporter = TestProgress();
  reporter.onTestRunStart!([]);
  expect(reporter.onTestRunEnd!([], [], 'passed')).toBeUndefined();
});


it('names the still-running file in the final line when the run times out', async () => {
  vi.useFakeTimers();
  const publish = vi.spyOn(CheckOutput.prototype, 'publish').mockResolvedValue();
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const reporter = TestProgress();
  reporter.onTestRunStart!([{}] as TestSpecification[]);
  reporter.onTestModuleQueued!({ relativeModuleId: 'tests/timeout.test.ts' } as TestModule);
  await vi.advanceTimersByTimeAsync(60000);
  await reporter.onTestRunEnd!([], [], 'failed');
  const finalLine = 'files 0/1, tests 0 passed, 0 failed, 60s elapsed · failed · running: tests/timeout.test.ts (60s)';
  expect(stdout).toHaveBeenLastCalledWith(finalLine + '\n');
  expect(publish).toHaveBeenLastCalledWith(finalLine, [], true);
  const count = publish.mock.calls.length;
  await vi.advanceTimersByTimeAsync(30000);
  expect(publish).toHaveBeenCalledTimes(count);
});
