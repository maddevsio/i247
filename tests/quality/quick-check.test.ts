import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { quickCheck } from '../../src/quality/quick-check.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
it('runs conservative static gates and related tests with local changed files', () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '', stderr: '' });
  execute.mockReturnValueOnce({ status: 0, stdout: 'a'.repeat(40), stderr: '' })
    .mockReturnValueOnce({ status: 0, stdout: 'src/a.ts\0', stderr: '' })
    .mockReturnValueOnce({ status: 0, stdout: 'tests/new.test.ts\0', stderr: '' });
  expect(quickCheck(execute)).toBe(true);
  expect(execute.mock.calls.at(-1)).toEqual(['npm', ['exec', '--', 'vitest', 'related', '--run', '--coverage=false', '--passWithNoTests', 'src/a.ts', 'tests/new.test.ts', 'tests/quality/quick-check.npm-cache.test.ts']]);
  // Failed green-base observation selects full local phases, rather than permitting skips.
  expect(execute.mock.calls.some(call => call[1].includes('healthgate'))).toBe(true);
});
it('fails a local gate and defaults to conservative selection when observations fail', () => {
  const execute = vi.fn().mockReturnValue({ status: 1, stdout: '', stderr: '' });
  expect(quickCheck(execute)).toBe(false);
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: '', stderr: '' } as ReturnType<typeof spawnSync>);
  expect(quickCheck()).toBe(false);
});
it('omits build and related tests for verified docs-only changes', () => {
  const base = 'a'.repeat(40);
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '', stderr: '' });
  execute.mockReturnValueOnce({ status: 0, stdout: base, stderr: '' })
    .mockReturnValueOnce({ status: 0, stdout: 'README.md\0', stderr: '' })
    .mockReturnValueOnce({ status: 0, stdout: '', stderr: '' });
  // Local repository lookup and exact successful push proof.
  if (!process.env.GITHUB_REPOSITORY) execute.mockReturnValueOnce({ status: 0, stdout: 'o/r', stderr: '' });
  execute.mockReturnValueOnce({ status: 0, stdout: JSON.stringify({ workflow_runs: [{ head_sha: base, conclusion: 'success', event: 'push', head_branch: 'main' }] }), stderr: '' });
  expect(quickCheck(execute)).toBe(true);
  expect(execute.mock.calls.filter(call => call[0] === 'npm').map(call => call[1])).toEqual([['run', 'organisation'], ['run', 'adr']]);
});
