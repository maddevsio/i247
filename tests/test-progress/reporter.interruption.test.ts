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
  vi.spyOn(process, 'listenerCount').mockReturnValue(0);
  const intervals = vi.spyOn(globalThis, 'setInterval');
  const reporter = TestProgress();
  const hung = { relativeModuleId: 'tests/hung.test.ts', state: () => 'failed', diagnostic: () => ({ duration: 100 }) } as TestModule;
  reporter.onTestRunStart!([{}] as TestSpecification[]);
  reporter.onTestModuleQueued!(hung);
  process.listeners(signal).at(-1)!(signal);
  const artifact = join(temporary.path, 'test-progress.json');
  const finalArtifact = readFileSync(artifact, 'utf8');
  const finalSummary = readFileSync(summary, 'utf8');
  expect(JSON.parse(finalArtifact)).toMatchObject({ final: true, line: expect.stringContaining('interrupted · running: tests/hung.test.ts') });
  const writes = stdout.mock.calls.length;
  reporter.onTestModuleEnd!(hung);
  // A heartbeat already queued before timer cleanup must also respect completion.
  (intervals.mock.calls[0][0] as () => void)();
  expect(stdout).toHaveBeenCalledTimes(writes);
  expect(readFileSync(artifact, 'utf8')).toBe(finalArtifact);
  expect(readFileSync(summary, 'utf8')).toBe(finalSummary);
});
