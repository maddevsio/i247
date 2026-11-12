import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { runCheckFast } from '../src/check-fast.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const execute = vi.mocked(spawnSync);
const observed = (status: number | null, stdout = '') => ({ status, stdout }) as ReturnType<typeof spawnSync>;
afterEach(() => { vi.restoreAllMocks(); execute.mockReset(); });

it('prints and executes only typecheck, lint and changed tests against the resolved merge base', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  execute.mockReturnValue(observed(0)).mockReturnValueOnce(observed(0, 'a'.repeat(40) + '\n'));
  expect(runCheckFast('origin/release')).toBe(true);
  expect(execute.mock.calls).toEqual([
    ['git', ['merge-base', 'HEAD', 'origin/release'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }],
    ['npm', ['run', 'typecheck'], { stdio: 'inherit' }],
    ['npm', ['run', 'lint'], { stdio: 'inherit' }],
    [process.execPath, ['node_modules/vitest/vitest.mjs', 'run', `--changed=${'a'.repeat(40)}`, '--passWithNoTests', '--coverage.enabled=false'], { stdio: 'inherit' }],
  ]);
  expect(output.mock.calls.map(([line]) => line)).toEqual(execute.mock.calls.map(([command, args]) => `check-fast: ${[command, ...args as string[]].join(' ')}`));
});

it('stops on missing merge base, empty revision, failed stage or terminated process', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  for (const result of [observed(1), observed(null), observed(0, '\n')]) {
    execute.mockReturnValueOnce(result);
    expect(runCheckFast('missing')).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockReset();
  }
  for (const failedStage of [0, 1, 2]) {
    execute.mockReturnValueOnce(observed(0, 'base'));
    for (let stage = 0; stage < failedStage; stage++) execute.mockReturnValueOnce(observed(0));
    execute.mockReturnValueOnce(observed(failedStage === 2 ? null : 2));
    expect(runCheckFast('origin/main')).toBe(false);
    expect(execute).toHaveBeenCalledTimes(failedStage + 2);
    execute.mockReset();
  }
});

it('maps the Make entry result to a failing or successful exit code and forwards its base', async () => {
  const args = process.argv;
  const exitCode = process.exitCode;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  process.argv = ['node', 'check-fast-main.ts', 'origin/topic'];
  try {
    for (const status of [1, 0]) {
      vi.resetModules();
      execute.mockReturnValue(observed(status, 'base'));
      await import('../src/check-fast-main.js');
      expect(process.exitCode).toBe(status);
      expect(execute).toHaveBeenCalledWith('git', ['merge-base', 'HEAD', 'origin/topic'], expect.any(Object));
    }
  } finally { process.argv = args; process.exitCode = exitCode; }
});

it('reads a non-main GitHub default when no base override is supplied and fails closed on missing repository facts', () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  execute.mockReturnValue(observed(0)).mockReturnValueOnce(observed(0, JSON.stringify({ defaultBranchRef: { name: 'trunk' } }))).mockReturnValueOnce(observed(0, 'base'));
  expect(runCheckFast('')).toBe(true);
  expect(execute).toHaveBeenCalledWith('git', ['merge-base', 'HEAD', 'origin/trunk'], expect.any(Object));
  for (const result of [observed(1), { error: new Error('missing'), status: 0 }, observed(0, '{}'), observed(0, 'invalid')]) {
    execute.mockReset().mockReturnValue(result as ReturnType<typeof spawnSync>);
    expect(() => runCheckFast('')).toThrow();
    expect(execute).toHaveBeenCalledOnce();
  }
});
