import { afterEach, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { quickCheck } from '../../src/quality/quick-check.js';
vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
it('runs static checks then related tests including tracked and untracked paths', () => {
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '', stderr: '' });
  execute.mockReturnValueOnce({ status: 0, stdout: 'base\n' }).mockReturnValueOnce({ status: 0, stdout: 'src/a.ts\0' }).mockReturnValueOnce({ status: 0, stdout: 'src/a.ts\0tests/new.test.ts\0' });
  expect(quickCheck(execute)).toBe(true);
  expect(execute.mock.calls.slice(3, 10).map(call => call[1][1])).toEqual(['organisation', 'adr', 'typecheck', 'lint', 'duplicates', 'deadcode', 'healthgate']);
  expect(execute.mock.calls.at(-1)).toEqual(['npm', ['exec', '--', 'vitest', 'related', '--run', '--coverage=false', '--passWithNoTests', 'src/a.ts', 'tests/new.test.ts']]);
});
it('fails closed at git and static boundaries and omits tests for no changes', () => {
  const execute = vi.fn().mockReturnValue({ status: 0, stdout: '', stderr: '' });
  for (const failure of [0, 1, 2, 3]) {
    execute.mockClear();
    for (let index = 0; index <= failure; index++) execute.mockReturnValueOnce({ status: index === failure ? 1 : 0, stdout: '', stderr: '' });
    expect(quickCheck(execute)).toBe(false);
  }
  execute.mockClear();
  expect(quickCheck(execute)).toBe(true);
  expect(execute).toHaveBeenCalledTimes(10);
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  expect(quickCheck()).toBe(false);
});
