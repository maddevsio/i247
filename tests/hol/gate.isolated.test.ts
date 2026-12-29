import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { runGate } from '../../tools/hol/gate.ts';
import * as evidence from '../../tools/hol/evidence.ts';
import * as scanner from '../../tools/hol/runtime.ts';

vi.mock('../../tools/hol/evidence.ts', { spy: true });
vi.mock('../../tools/hol/runtime.ts', { spy: true });

function fixture(root: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.test');
  writeFileSync(join(root, '.tracked'), 'original');
  symlinkSync('.tracked', join(root, 'link'));
  const commit = () => { git('add', '.'); git('commit', '-qm', 'Fixture'); };
  commit();
  return commit;
}

const clean = { score: 100, counts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, locations: [] };

it('scans the selected Git snapshot and records only successful verdicts', () => {
  const directory = temporaryDirectory('hol-gate-');
  const output = temporaryDirectory('hol-output-');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const scan = vi.mocked(scanner.scan).mockImplementation((_work, source, tracked) => {
    expect(tracked).toEqual(new Set(['.tracked', 'link']));
    expect(readFileSync(join(source, 'link'), 'utf8')).toBe('original');
    return clean;
  });
  try {
    fixture(directory.path);
    const env = { PATH: '/bin', GITHUB_OUTPUT: join(output.path, 'output'), GITHUB_STEP_SUMMARY: join(output.path, 'summary'),
      GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1', RUNNER_TEMP: output.path };
    expect(runGate('HEAD', directory.path, env)).toBe(0);
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toContain('verified=true');
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')).toContain('PASS');
    writeFileSync(join(directory.path, '.tracked'), 'local edit');
    scan.mockReturnValueOnce({ ...clean, score: 77 });
    expect(runGate('HEAD', directory.path, {})).toBe(1);
    expect(log).toHaveBeenCalledWith('Local changes are outside the tracked snapshot.');
    vi.mocked(evidence.readReuse).mockReturnValueOnce({ ...clean, run: '42', attempt: '1' });
    expect(runGate('HEAD', directory.path, {})).toBe(0);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(runGate('missing', directory.path, {})).toBe(2);
    scan.mockImplementationOnce(() => { throw new Error('private subprocess output'); });
    expect(runGate('HEAD', directory.path, {})).toBe(2);
    expect(log.mock.calls.flat().join('\n')).not.toContain('private subprocess output');
  } finally { vi.restoreAllMocks(); directory.remove(); output.remove(); }
});

it('refuses archive exclusions and links outside the snapshot', () => {
  const directory = temporaryDirectory('hol-snapshot-');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const commit = fixture(directory.path);
    const rejects = (diagnostic: string) => {
      commit();
      expect(runGate('HEAD', directory.path, {})).toBe(2);
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining(diagnostic));
    };
    writeFileSync(join(directory.path, '.tracked'), '$Format:%H$');
    writeFileSync(join(directory.path, '.gitattributes'), '.tracked export-subst\n');
    rejects('archive differs');
    writeFileSync(join(directory.path, '.gitattributes'), '');
    mkdirSync(join(directory.path, 'files'));
    symlinkSync('../../../outside', join(directory.path, 'files/outside'));
    rejects('link leaves tracked scope');
    writeFileSync(join(directory.path, '.gitattributes'), '.tracked export-ignore\n');
    rejects('archive differs');
  } finally { log.mockRestore(); directory.remove(); }
});

it('runs the actual Make entry point without installing dependencies to diagnose an invalid ref', () => {
  const result = spawnSync('make', ['hol', 'HOL_REF=fixture-missing-revision'], { encoding: 'utf8' });
  expect(result.status).toBe(2);
  expect(result.stdout).toContain('HOL Guard 3.62.0 · ERROR · Git snapshot failed');
});
