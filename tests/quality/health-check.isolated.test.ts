import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { runHealthCheck } from '../../src/quality/health-check.ts';
vi.mock('node:fs', () => ({ readFileSync: vi.fn() }));
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
const floor = { clones: 0, clonedLines: 0, deadCodeFindings: 1, deadCodeLines: 3 };
const measured = { health: { score: 81, dimensions: [{ id: 'complexity', score: 77, lines: 0 }, { id: 'dead-code', score: 99, lines: 3 }] }, deadCode: { findings: 1 } };
beforeEach(() => {
  vi.mocked(readFileSync).mockImplementation(path => {
    const name = String(path);
    if (name.includes('health-baseline')) return JSON.stringify(floor);
    if (name.includes('jscpd-dashboard')) return JSON.stringify(measured);
    if (name.includes('health-duplicates')) return JSON.stringify({ statistics: { total: { clones: 0, duplicatedLines: 0 } } });
    return JSON.stringify({ summary: { totalFiles: 0, files: [] } });
  });
  vi.mocked(execFileSync).mockImplementation((_command, args) => {
    if (args![0] === 'merge-base') return 'abc\n';
    if (args![0] === 'ls-tree') return 'entry';
    return JSON.stringify(floor);
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); process.exitCode = 0; });
it('entry point reports without Git or enforcement; check mode compares the main ancestor', async () => {
  await import('../../src/quality/health-main.ts');
  expect(execFileSync).not.toHaveBeenCalled();
  runHealthCheck(true);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Health 81; complexity 77'));
  expect(execFileSync).toHaveBeenCalledWith('git', ['merge-base', 'HEAD', 'origin/main'], { encoding: 'utf8' });
  expect(execFileSync).toHaveBeenCalledWith('git', ['show', 'abc:contracts/health-baseline.json'], { encoding: 'utf8' });
  expect(process.exitCode).not.toBe(1);
});
it('permits initial introduction only when the inspected ancestor has no baseline', () => {
  vi.stubEnv('I247_HEALTH_DIRECTORY', '/runner/attempt');
  vi.mocked(execFileSync).mockReturnValueOnce('abc').mockReturnValueOnce('');
  runHealthCheck(true);
  expect(process.exitCode).not.toBe(1);
  expect(vi.mocked(execFileSync).mock.calls).toHaveLength(2);
  expect(readFileSync).toHaveBeenCalledWith('/runner/attempt/health/jscpd-dashboard.json', 'utf8');
});
it('fails closed on missing history, invalid files, score regression and a lowered contract', () => {
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('missing\nhistory'); });
  runHealthCheck(true);
  expect(console.error).toHaveBeenCalledWith('missing history');
  expect(process.exitCode).toBe(1);
  vi.mocked(readFileSync).mockReturnValueOnce('invalid');
  runHealthCheck(false);
  expect(console.error).toHaveBeenCalledTimes(2);
  vi.mocked(execFileSync).mockReturnValueOnce('abc').mockReturnValueOnce('entry').mockReturnValueOnce(JSON.stringify({ ...floor, deadCodeLines: 2 }));
  runHealthCheck(true);
  expect(console.error).toHaveBeenLastCalledWith('deadCodeLines baseline may only tighten');
  vi.mocked(readFileSync).mockReturnValueOnce(JSON.stringify(measured)).mockReturnValueOnce(JSON.stringify({ summary: { totalFiles: 0, files: [] } }))
    .mockReturnValueOnce(JSON.stringify({ ...floor, deadCodeLines: 2 }));
  runHealthCheck(true);
  expect(console.error).toHaveBeenLastCalledWith('deadCodeLines count above committed baseline');
});
