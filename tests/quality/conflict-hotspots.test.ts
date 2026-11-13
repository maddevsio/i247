import * as childProcess from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { conflictHotspots } from '../../src/quality/conflict-hotspots.js';

it('counts manual resolutions, excludes clean merges and respects the duration', () => {
  const directory = temporaryDirectory('conflict-hotspots-');
  const git = (...args: string[]) => childProcess.execFileSync('git', args, { cwd: directory.path, encoding: 'utf8', stdio: 'pipe' });
  const commit = (text: string, files = ['shared.txt']) => {
    for (const file of files) writeFileSync(join(directory.path, file), text);
    git('add', '.'); git('commit', '-qm', text);
  };
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'fixture@example.com'); git('config', 'user.name', 'Fixture');
    const files = ['shared.txt', 'alpha.txt', 'zeta.txt'];
    commit('base', files);
    git('checkout', '-qb', 'feature'); commit('feature', files);
    git('checkout', '-q', 'main'); commit('main', files);
    expect(() => git('merge', '--no-ff', 'feature', '-m', 'merge')).toThrow();
    commit('resolution', files);
    git('checkout', '-qb', 'second'); commit('second');
    git('checkout', '-q', 'main'); commit('other');
    expect(() => git('merge', '--no-ff', 'second', '-m', 'second merge')).toThrow();
    commit('second resolution');
    git('checkout', '-qb', 'clean'); writeFileSync(join(directory.path, 'clean.txt'), 'clean');
    git('add', '.'); git('commit', '-qm', 'clean');
    git('checkout', '-q', 'main'); git('merge', '--no-ff', 'clean', '-m', 'clean merge');
    for (const side of ['octopus-one', 'octopus-two']) {
      git('checkout', '-qb', side, 'main');
      writeFileSync(join(directory.path, side), side); git('add', '.'); git('commit', '-qm', side);
    }
    git('checkout', '-q', 'main'); git('merge', '--no-ff', 'octopus-one', 'octopus-two', '-m', 'octopus');
    expect(git('show', '--format=', '--remerge-diff', '--name-only', '-z', 'HEAD')).toContain('Skipping remerge-diff for octopus merges');
    const previous = process.cwd();
    process.chdir(directory.path);
    let report;
    try { report = conflictHotspots('1d'); } finally { process.chdir(previous); }
    expect(report).toEqual({ since: '1d', files: [{ file: 'shared.txt', count: 2 }, { file: 'alpha.txt', count: 1 }, { file: 'zeta.txt', count: 1 }] });
    expect(conflictHotspots('1h', directory.path, Date.now() + 86400000).files).toEqual([]);
  } finally { directory.remove(); }
}, 30000);

it.each(['0d', '-1d', 'today', '99999999999999999w', '1w'])('rejects invalid or out of range durations: %s', duration => {
  expect(() => conflictHotspots(duration, '.', 1000)).toThrow('--since requires a positive duration');
});

it('propagates an unavailable Git repository', () => {
  const directory = temporaryDirectory('not-git-');
  try { expect(() => conflictHotspots('1d', directory.path)).toThrow('Cannot read local Git history'); }
  finally { directory.remove(); }
});
