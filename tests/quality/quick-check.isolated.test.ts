import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { quickCheck } from '../../src/quality/quick-check.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
vi.mock('node:fs', () => ({ existsSync: vi.fn(), readFileSync: vi.fn() }));
const env = { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_NAME: 'test/quick-check', GITHUB_REPOSITORY: 'o/r' };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(existsSync).mockReturnValue(true);
  vi.mocked(readFileSync).mockReturnValue('# Documentation\n')
    .mockReturnValueOnce(JSON.stringify({ documentation: ['README.md'], adr: [] }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
function spawnResult(stdout = '', status = 0): ReturnType<NonNullable<Parameters<typeof quickCheck>[0]>> {
  return { status, stdout, stderr: '', pid: 0, output: [null, stdout, ''], signal: null };
}

it('runs conservative static gates and related tests with local changed files', () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const execute = vi.fn<NonNullable<Parameters<typeof quickCheck>[0]>>().mockReturnValue(spawnResult());
  execute.mockReturnValueOnce(spawnResult('a'.repeat(40)))
    .mockReturnValueOnce(spawnResult('src/a.ts\0'))
    .mockReturnValueOnce(spawnResult('tests/new.test.ts\0'));
  expect(quickCheck(execute, env)).toBe(true);
  expect(execute.mock.calls.at(-1)).toEqual(['npm', ['exec', '--', 'vitest', 'related', '--run', '--coverage=false', '--passWithNoTests', 'src/a.ts', 'tests/new.test.ts', 'tests/quality/quick-check.npm-cache.non-isolated.test.ts']]);
  // Failed green-base observation selects full local phases, rather than permitting skips.
  expect(execute.mock.calls.some(call => call[1].includes('healthgate'))).toBe(true);
});
it('reports a spawn error instead of discarding it', () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const error = Object.assign(new Error('spawnSync npm ENOBUFS'), { code: 'ENOBUFS' });
  expect(quickCheck(vi.fn().mockReturnValue({ status: null, stdout: 'partial', stderr: 'partial error', error }), env)).toBe(false);
  expect(stderr.mock.calls.map(call => String(call[0])).join('')).toContain('ENOBUFS');
});

it('fails a local gate and defaults to conservative selection when observations fail', () => {
  const execute = vi.fn<NonNullable<Parameters<typeof quickCheck>[0]>>().mockReturnValue(spawnResult('', 1));
  expect(quickCheck(execute, env)).toBe(false);
  vi.mocked(spawnSync).mockReturnValue({ status: 1, stdout: '', stderr: '' } as ReturnType<typeof spawnSync>);
  // Cover the CLI defaults through a controlled process boundary.
  for (const name of [...Object.keys(env), 'EXPECTED_MERGE', 'EXPECTED_BASE']) vi.stubEnv(name, undefined);
  expect(quickCheck()).toBe(false);
});
it('omits build and related tests for verified docs-only changes', () => {
  const base = 'a'.repeat(40);
  const execute = vi.fn<NonNullable<Parameters<typeof quickCheck>[0]>>().mockReturnValue(spawnResult());
  execute.mockReturnValueOnce(spawnResult(base))
    .mockReturnValueOnce(spawnResult('README.md\0'))
    .mockReturnValueOnce(spawnResult());
  // Exact successful push proof for the controlled repository and merge base.
  execute.mockReturnValueOnce(spawnResult(JSON.stringify({ workflow_runs: [{ head_sha: base, conclusion: 'success', event: 'push', head_branch: 'main' }] })));
  expect(quickCheck(execute, env)).toBe(true);
  expect(execute).toHaveBeenCalledWith('gh', ['api', `repos/o/r/actions/workflows/check.yml/runs?branch=main&event=push&head_sha=${base}&status=success&per_page=100`]);
  expect(execute.mock.calls.filter(call => call[0] === 'npm').map(call => call[1])).toEqual([['run', 'organisation'], ['run', 'adr']]);
});
it('runs every local gate and the full test suite for a main push without observing changed files', () => {
  const execute = vi.fn<NonNullable<Parameters<typeof quickCheck>[0]>>().mockReturnValue(spawnResult());
  expect(quickCheck(execute, { ...env, GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'main' })).toBe(true);
  expect(execute).toHaveBeenCalledTimes(8);
  expect(execute).toHaveBeenCalledWith('npm', ['run', 'lint']);
  expect(execute.mock.calls.every(([command]) => command === 'npm')).toBe(true);
  expect(execute).toHaveBeenCalledWith('npm', ['run', 'healthgate']);
  expect(execute).toHaveBeenCalledWith('npm', ['run', 'build']);
  expect(execute.mock.calls.at(-1)).toEqual(['npm', ['exec', '--', 'vitest', 'run', '--coverage=false']]);
});
