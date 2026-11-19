import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cliInput } from '../../src/cli/cli-input.js';
import { loadConfig } from '../../src/config/config-file.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { showSense } from '../../src/sensors/sense-cli.js';
import { renderSense, sense } from '../../src/sensors/sense.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const day = 86400000;
const now = Date.UTC(2026, 0, 15);

function history(root: string) {
  const git = (args: string[], time = now) => execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: 'pipe',
    env: { ...process.env, GIT_AUTHOR_DATE: new Date(time).toISOString(), GIT_COMMITTER_DATE: new Date(time).toISOString() },
  });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Fixture']);
  git(['config', 'user.email', 'fixture@example.com']);
  const commit = (message: string, files: string[], time: number) => {
    for (const file of files) writeFileSync(join(root, file), message);
    git(['add', '.']);
    git(['commit', '-qm', message], time);
  };
  commit('base', ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'old.ts'], now - 9 * day);
  return (ageDays: number, files: string[]) => {
    const at = now - ageDays * day;
    git(['switch', '-qc', 'feature']);
    commit('feature', files, at);
    git(['switch', '-q', 'main']);
    commit('main', files, at);
    expect(() => git(['merge', '--no-ff', 'feature'], at)).toThrow();
    commit('resolution', files, at);
    git(['branch', '-d', 'feature']);
  };
}

it('uses the same seven-day top three in SENSE and scheduled digests', async () => {
  const { config, directory } = scheduleFixture('changed');
  onTestFinished(directory.remove);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  onTestFinished(() => clock.mockRestore());
  mockSharedSensorWorker();
  const merge = history(directory.path);
  merge(8, ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'old.ts']);
  merge(6, ['a.ts', 'c.ts', 'b.ts', 'd.ts']);
  merge(2, ['a.ts', 'c.ts', 'b.ts']);
  merge(0.5, ['a.ts']);
  merge(0.25, ['a.ts']);

  config.context = {};
  config.scheduling!.schedules.quota.contents = { kind: 'sensors', sensors: ['conflicts'], condition: 'changed' };
  const path = join(directory.path, 'factory.json');
  const save = (settings: object) => writeFileSync(path, JSON.stringify({ ...config, sensors: { conflicts: settings } }));
  save({});
  const baseline = await sense(loadConfig(path), 'example', 'conflicts');
  expect(baseline.sensors[0].data).toEqual({ since: '1d', files: [{ file: 'a.ts', count: 2 }] });
  save({ historyDays: 7 });
  const full = await sense(loadConfig(path), 'example', 'conflicts');
  const ranked = [{ file: 'a.ts', count: 4 }, { file: 'b.ts', count: 2 }, { file: 'c.ts', count: 2 }, { file: 'd.ts', count: 1 }];
  expect(full.sensors[0].data).toEqual({ since: '7d', files: ranked });

  save({ historyDays: 7, topN: 3 });
  const limited = await sense(loadConfig(path), 'example', 'conflicts');
  expect(limited.sensors[0].data).toEqual({ since: '7d', topN: 3, files: ranked.slice(0, 3) });
  const output = 'a.ts — 4, b.ts — 2, c.ts — 2';
  const scheduled = await runSchedules(loadConfig(path), 'example', true, { now: () => now });
  for (const [role, heading, digestHeading] of [
    ['coordinator', 'Conflicts over 7 days · top 3', 'Conflicts over 7 days; top 3'],
    ['supervisor', 'Конфликты за 7 дней · топ-3', 'Конфликты за 7 дней; топ-3'],
  ]) {
    const write = vi.fn();
    await showSense(cliInput(['sense', '--config', path, '--project', 'example', '--sensor', 'conflicts', '--role', role], write));
    expect.soft(write.mock.lastCall?.[0]).toBe(`${heading}: ${output} · act-now=no\n`);
    expect.soft(scheduled.messages.find(message => message.role === role)?.message.split('\n')).toContain(`${digestHeading}: ${output}; act-now=no`);
  }
});

it('renders an empty default window and keeps command overrides readable', async () => {
  const directory = temporaryDirectory('conflicts-empty-');
  onTestFinished(directory.remove);
  history(directory.path);
  const config = configuration();
  config.root = directory.path;
  config.context = {};
  const empty = await sense(config, 'example', 'conflicts');
  expect(renderSense(empty)).toBe('Conflicts over 1 day: no conflicts · act-now=no\n');
  expect(renderSense(empty, false, true, 'ru')).toBe('Конфликты за 1 день: нет конфликтов · act-now=no\n');
  const path = join(directory.path, 'factory.json');
  writeFileSync(path, JSON.stringify({ ...config, sensors: { conflicts: {
    command: [process.execPath, '-p', 'JSON.stringify({size: 1})'],
  } } }));
  const write = vi.fn();
  await showSense(cliInput(['sense', '--config', path, '--project', 'example', '--sensor', 'conflicts', '--role', 'reviewer'], write));
  expect(write.mock.lastCall?.[0]).toBe('conflicts: size=1 · act-now=no\n');
});
