import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { runDuplicateCheck } from '../../src/quality/duplicate-check.ts';
import { temporaryDirectory } from '../fixtures/temp-directory.ts';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); process.exitCode = 0; });

it('executes the configured scan, preserves raw JSON and gates the semantic count', async () => {
  const directory = temporaryDirectory('duplicate-check-');
  const original = process.cwd();
  try {
    process.chdir(directory.path);
    mkdirSync('dist/code-quality/duplicates', { recursive: true });
    writeFileSync('.jscpd.json', '{"path":[]}');
    const report = 'dist/code-quality/duplicates/jscpd-report.json';
    writeFileSync(report, 'stale');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const scan = vi.mocked(spawnSync).mockImplementation(() => {
      expect(existsSync(report)).toBe(false);
      writeFileSync(report, '{"duplicates":[]}');
      return { status: 0 } as ReturnType<typeof spawnSync>;
    });
    runDuplicateCheck();
    expect(process.exitCode).not.toBe(1);
    expect(JSON.parse(readFileSync(report, 'utf8'))).toEqual({ duplicates: [] });
    expect(JSON.parse(readFileSync('dist/code-quality/duplicates/classification.json', 'utf8'))).toMatchObject({ raw: 0, blocking: 0 });
    expect(scan).toHaveBeenCalledWith('node_modules/.bin/jscpd', expect.arrayContaining(['--config', '.jscpd.json', '--fail-on-empty']), { stdio: 'inherit' });
    scan.mockImplementationOnce(() => {
      const match = { name: 'unknown.ts', startLoc: { line: 1, column: 0, position: 0 }, endLoc: { line: 1, column: 2, position: 2 } };
      writeFileSync(report, JSON.stringify({ duplicates: [{ firstFile: match, secondFile: match, lines: 5 }] }));
      return { status: 1 } as ReturnType<typeof spawnSync>;
    });
    runDuplicateCheck();
    expect(process.exitCode).toBe(1);
    expect(console.log).toHaveBeenLastCalledWith('Duplicates: 1 raw, 0 static-import-only, 1 blocking');
    scan.mockImplementationOnce(() => { writeFileSync(report, '{"duplicates":[]}'); return { status: 1 } as ReturnType<typeof spawnSync>; });
    runDuplicateCheck();
    expect(console.error).toHaveBeenLastCalledWith('Scanner failed without duplicate findings');
    scan.mockImplementationOnce(() => { writeFileSync(report, '{"duplicates":[{"firstFile":{},"secondFile":{},"lines":5}]}'); return { status: 0 } as ReturnType<typeof spawnSync>; });
    runDuplicateCheck();
    expect(process.exitCode).toBe(1);
    scan.mockReturnValueOnce({ status: null, error: new Error('spawn failed') } as ReturnType<typeof spawnSync>);
    runDuplicateCheck();
    expect(console.error).toHaveBeenLastCalledWith('Duplicate scanner did not complete');
    scan.mockReturnValueOnce({ status: 2 } as ReturnType<typeof spawnSync>);
    runDuplicateCheck();
    expect(console.error).toHaveBeenLastCalledWith('Duplicate scanner did not complete');
    const argv = process.argv;
    process.argv = [...argv, '--duplicates'];
    try { await import('../../src/quality/health-main.ts'); } finally { process.argv = argv; }
    expect(scan).toHaveBeenCalledTimes(7);
  } finally { process.chdir(original); directory.remove(); }
});
