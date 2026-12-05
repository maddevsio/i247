import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import { runCli } from '../../src/cli/cli.js';
import { loadConfig } from '../../src/config/config-file.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { showSense } from '../../src/sensors/sense-cli.js';
import { renderSense, sense } from '../../src/sensors/sense.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const day = 86400000;
const now = Date.UTC(2026, 0, 15);
const topThree = 'a.ts — 4, b.ts — 2, c.ts — 2';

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

function conflictFixture() {
  const { config, directory } = scheduleFixture('changed');
  onTestFinished(directory.remove);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  onTestFinished(() => clock.mockRestore());
  const merge = history(directory.path);
  writeFileSync(join(directory.path, '.git', 'info', 'exclude'), '/.state/\n');
  merge(8, ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'old.ts']);
  merge(6, ['a.ts', 'c.ts', 'b.ts', 'd.ts']);
  merge(2, ['a.ts', 'c.ts', 'b.ts']);
  merge(0.5, ['a.ts']);
  merge(0.25, ['a.ts']);

  config.context = {};
  config.scheduling!.schedules.quota.contents = { kind: 'sensors', sensors: ['conflicts'], condition: 'changed' };
  const path = join(directory.path, 'factory.json');
  const save = (settings: object) => writeFileSync(path, JSON.stringify({ ...config, sensors: { conflicts: settings } }));
  return { config, merge, path, save };
}

it('shows the seven-day top three from public SENSE in the role or project language', async () => {
  const { config, path, save } = conflictFixture();
  save({});
  const baseline = await sense(loadConfig(path), 'example', 'conflicts');
  expect(baseline.sensors[0].data).toEqual({ since: '1d', files: [{ file: 'a.ts', count: 2 }] });
  save({ historyDays: 7 });
  const full = await sense(loadConfig(path), 'example', 'conflicts');
  const ranked = [{ file: 'a.ts', count: 4 }, { file: 'b.ts', count: 2 }, { file: 'c.ts', count: 2 }, { file: 'd.ts', count: 1 }];
  expect(full.sensors[0].data).toEqual({ since: '7d', files: ranked });

  save({ historyDays: 7, topN: 3 });
  const raw = await sense(loadConfig(path), 'example', 'conflicts');
  expect(raw.sensors[0].data).toEqual({ since: '7d', topN: 3, files: ranked });
  for (const [role, heading] of [
    ['supervisor', 'Конфликты за 7 дней · топ-3'],
    ['coordinator', 'Conflicts over 7 days · top 3'],
    ['', 'Конфликты за 7 дней · топ-3'],
  ]) {
    config.language = role ? 'en' : 'ru';
    save({ historyDays: 7, topN: 3 });
    const selector = role ? ['--role', role] : [];
    const write = vi.fn<(text: string) => void>();
    await runCli(['sense', '--config', path, '--sensor', 'conflicts', '--quiet', ...selector], write);
    expect(write.mock.lastCall?.[0]).toBe(`${heading}: ${topThree} · act-now=no\n`);
  }
});

it('shows the same seven-day top three in both scheduled digest languages', async () => {
  const { path, save } = conflictFixture();
  mockSharedSensorWorker();
  save({ historyDays: 7, topN: 3 });
  const scheduled = await runSchedules(loadConfig(path), 'example', true, { now: () => now });
  for (const [role, heading] of [
    ['coordinator', 'Conflicts over 7 days; top 3'],
    ['supervisor', 'Конфликты за 7 дней; топ-3'],
  ]) {
    expect(scheduled.messages.find(message => message.role === role)?.message.split('\n')).toContain(`${heading}: ${topThree}; act-now=no`);
  }
});

it('keeps a threshold on the fourth ranked file active when only three files are displayed', async () => {
  const { config, path, save } = conflictFixture();
  mockSharedSensorWorker();
  config.scheduling!.schedules.quota.contents = { kind: 'sensors', sensors: ['conflicts'], condition: 'threshold' };
  const thresholds = [{ path: 'files.3.count', above: 0 }];
  const settings = { historyDays: 7, thresholds };
  const cliArgs = ['sense', '--config', path, '--sensor', 'conflicts', '--quiet'];
  const write = vi.fn<(text: string) => void>();
  save(settings);
  await runCli([...cliArgs, '--format', 'json'], write);
  expect(JSON.parse(write.mock.lastCall![0])).toHaveProperty('sensors.0', expect.objectContaining({ actNow: true, thresholds: [{ ...thresholds[0], value: 1 }] }));
  expect((await runSchedules(loadConfig(path), 'example', true, { now: () => now })).messages).toHaveLength(2);

  save({ ...settings, topN: 3 });
  await runCli([...cliArgs, '--format', 'json'], write);
  const capped: unknown = JSON.parse(write.mock.lastCall![0]);
  expect(capped).toHaveProperty('sensors.0', expect.objectContaining({ actNow: true, thresholds: [{ ...thresholds[0], value: 1 }] }));
  expect(capped).toHaveProperty('sensors.0.data.files.length', 3);
  await runCli(cliArgs, write);
  expect(write.mock.lastCall![0]).toBe(`Conflicts over 7 days · top 3: ${topThree} · act-now=yes\n`);
  const scheduled = await runSchedules(loadConfig(path), 'example', true, { now: () => now });
  expect(scheduled.messages.map(({ role }) => role)).toEqual(['supervisor', 'coordinator']);
  for (const [role, heading] of [
    ['supervisor', 'Конфликты за 7 дней; топ-3'],
    ['coordinator', 'Conflicts over 7 days; top 3'],
  ]) {
    const lines = scheduled.messages.find(message => message.role === role)?.message.split('\n');
    expect(lines).toContain('conflicts · files.3.count=1 > 0.');
    expect(lines).toContain(`${heading}: ${topThree}; act-now=yes`);
  }
});

it('refreshes both changed digests when only an off-list threshold value changes', async () => {
  const { merge, path, save } = conflictFixture();
  mockSharedSensorWorker();
  save({ historyDays: 7, topN: 3, thresholds: [{ path: 'files.3.count', above: 0 }] });
  const send = vi.fn();
  const pass = (at: number) => runSchedules(loadConfig(path), 'example', false, { driver: { send }, now: () => at });

  const first = (await pass(now)).messages;
  expect(first.map(({ role }) => role)).toEqual(['supervisor', 'coordinator']);
  for (const { message } of first) {
    expect(message).toContain('conflicts · files.3.count=1 > 0.');
    expect(message).toContain(`${topThree}; act-now=yes`);
    expect(message).not.toContain('d.ts');
  }
  expect((await pass(now + 10000)).messages).toEqual([]);

  merge(0.125, ['d.ts']);
  const changed = (await pass(now + 20000)).messages;
  expect(changed).toEqual(first.map(message => ({
    ...message, message: message.message.replace('files.3.count=1', 'files.3.count=2'),
  })));
  expect((await pass(now + 30000)).messages).toEqual([]);
  expect(send).toHaveBeenCalledTimes(4);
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
  const write = vi.fn<(text: string) => void>();
  await showSense(cliInput(['sense', '--config', path, '--sensor', 'conflicts', '--role', 'reviewer'], write));
  expect(write.mock.lastCall?.[0]).toBe('conflicts: size=1 · act-now=no\n');
});
