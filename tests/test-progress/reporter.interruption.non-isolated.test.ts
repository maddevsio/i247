import { EventEmitter } from 'node:events';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { TestModule, TestSpecification } from 'vitest/node';
import TestProgress from '../../src/test-progress/reporter.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const temporary = temporaryDirectory('interrupted-progress-');
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each(['SIGINT', 'SIGTERM'] as const)('keeps final interruption evidence after late callbacks following %s', signal => {
  vi.useFakeTimers();
  vi.stubEnv('RUNNER_TEMP', temporary.path);
  const summary = join(temporary.path, 'summary.md');
  vi.stubEnv('TEST_PROGRESS_SUMMARY', summary);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process, 'kill').mockReturnValue(true);
  // Preserve the IPC listener count used by the Vitest worker.
  vi.spyOn(process, 'listenerCount').mockImplementation(event =>
    event === signal ? 0 : EventEmitter.prototype.listenerCount.call(process, event));
  const intervals = vi.spyOn(globalThis, 'setInterval');
  const reporter = TestProgress();
  const hung = { relativeModuleId: 'tests/hung.test.ts', state: () => 'failed', diagnostic: () => ({ duration: 100 }) } as TestModule;
  reporter.onTestRunStart!([{}] as TestSpecification[]);
  reporter.onTestModuleQueued!(hung);
  process.listeners(signal).at(-1)!(signal);
  const artifact = join(temporary.path, 'test-progress.json');
  const finalArtifact = readFileSync(artifact, 'utf8');
  const finalSummary = readFileSync(summary, 'utf8');
  expect(JSON.parse(finalArtifact)).toMatchObject({ final: true, line: asymmetric.stringContaining('interrupted · running: tests/hung.test.ts') });
  const writes = stdout.mock.calls.length;
  reporter.onTestModuleEnd!(hung);
  // A heartbeat already queued before timer cleanup must also respect completion.
  (intervals.mock.calls[0][0] as () => void)();
  expect(stdout).toHaveBeenCalledTimes(writes);
  expect(readFileSync(artifact, 'utf8')).toBe(finalArtifact);
  expect(readFileSync(summary, 'utf8')).toBe(finalSummary);
});

it.each(['discovery', 'patch'])('awaited completion does not wait for a 300ms %s failure', async phase => {
  vi.useFakeTimers();
  vi.stubEnv('RUNNER_TEMP', temporary.path);
  vi.stubEnv('TEST_PROGRESS_SUMMARY', join(temporary.path, 'summary.md'));
  vi.stubEnv('GITHUB_JOB', 'check');
  const failed = vi.fn();
  const request = vi.fn<typeof fetch>().mockImplementation(() => new Promise((_resolve, reject) => {
    setTimeout(() => { failed(); reject(new Error('delayed Checks failure')); }, 300);
  }));
  if (phase === 'patch') request.mockResolvedValueOnce(new Response(JSON.stringify({
    jobs: [{ name: 'check', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/99' }],
  })));
  vi.stubGlobal('fetch', request);
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const reporter = TestProgress();
  reporter.onTestRunStart!([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(phase === 'patch' ? 2 : 1);
  const completed = vi.fn();
  const completion = Promise.resolve(reporter.onTestRunEnd!([], [], 'passed')).then(completed);
  await vi.advanceTimersByTimeAsync(0);
  expect(completed).toHaveBeenCalledOnce();
  expect(failed).not.toHaveBeenCalled();
  const artifact = join(temporary.path, 'test-progress.json');
  const finalArtifact = readFileSync(artifact, 'utf8');
  expect(JSON.parse(finalArtifact)).toMatchObject({ final: true, line: asymmetric.stringContaining('passed · running: none') });
  await vi.advanceTimersByTimeAsync(299);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await completion;
  expect(failed).toHaveBeenCalledOnce();
  expect(stderr).not.toHaveBeenCalled();
  expect(readFileSync(artifact, 'utf8')).toBe(finalArtifact);
});
