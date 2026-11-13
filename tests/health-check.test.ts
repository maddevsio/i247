import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runHealthCheck } from '../src/health-check.ts';
vi.mock('node:fs', () => ({ readFileSync: vi.fn() }));
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const floor = { health: 80, complexity: 76, denseFiles: {} };
beforeEach(() => {
  vi.mocked(readFileSync).mockImplementation(path => JSON.stringify(String(path).includes('health-baseline') ? floor
    : String(path).includes('jscpd-health') ? { health: { score: 81, dimensions: [{ id: 'complexity', score: 77 }] } }
      : { summary: { totalFiles: 0, files: [] } }));
  vi.mocked(execFileSync).mockImplementation((_command, args) => args![0] === 'merge-base' ? 'abc\n' : args![0] === 'ls-tree' ? 'entry' : JSON.stringify(floor));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); process.exitCode = 0; });
it('entry point reports without Git or enforcement; check mode compares the main ancestor', async () => {
  await import('../src/health-main.ts');
  expect(execFileSync).not.toHaveBeenCalled();
  runHealthCheck(true);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Health 81; complexity 77'));
  expect(execFileSync).toHaveBeenCalledWith('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' });
  expect(execFileSync).toHaveBeenCalledWith('git', ['show', 'abc:contracts/health-baseline.json'], { encoding: 'utf8' });
  expect(process.exitCode).not.toBe(1);
});
it('permits initial introduction only when the inspected ancestor has no baseline', () => {
  vi.mocked(execFileSync).mockReturnValueOnce('abc').mockReturnValueOnce('');
  runHealthCheck(true);
  expect(process.exitCode).not.toBe(1);
  expect(vi.mocked(execFileSync).mock.calls).toHaveLength(2);
});
it('fails closed on missing history, invalid files, score regression and a lowered contract', () => {
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('missing\nhistory'); });
  runHealthCheck(true);
  expect(console.error).toHaveBeenCalledWith('missing history');
  expect(process.exitCode).toBe(1);
  vi.mocked(readFileSync).mockReturnValueOnce('invalid');
  runHealthCheck(false);
  expect(console.error).toHaveBeenCalledTimes(2);
  vi.mocked(execFileSync).mockReturnValueOnce('abc').mockReturnValueOnce('entry').mockReturnValueOnce(JSON.stringify({ ...floor, health: 81 }));
  runHealthCheck(true);
  expect(console.error).toHaveBeenLastCalledWith('Health baseline may only tighten');
  vi.mocked(readFileSync).mockReturnValueOnce(JSON.stringify({ health: { score: 79, dimensions: [{ id: 'complexity', score: 77 }] } }));
  runHealthCheck(true);
  expect(console.error).toHaveBeenLastCalledWith('Health score below committed baseline');
});
