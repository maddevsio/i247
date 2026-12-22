import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { coreStore } from '../../src/config/state/core-store.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { inspectLocalState, renderLocalState } from '../../src/onboarding/local-state.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { withDeliveryMarker } from '../../src/delivery/marker.js';
import { recordDisplacedRun } from '../../src/ci/priority-retry.js';
import { deliveryStep } from '../../src/delivery/step-log.js';
import { stringify } from 'yaml';
import { runCli } from '../../src/cli/cli.js';

async function expectIncompleteSetup(path: string, root: string) {
  writeFileSync(path, stringify({ ...configuration(), root, context: {}, state: { directory: '.i247' } }));
  let route = '';
  await runCli(['hello', '--config', path, '--format', 'json'], text => { route += text; });
  unlinkSync(path);
  expect(JSON.parse(route)).toMatchObject({
    route: 'setup', checked: 'Local state has missing ignore rules or tracked files.',
  });
}

it('reports ignore coverage before initial writes and catches tracked descendants', async () => {
  const temp = temporaryDirectory('local-ignore-');
  const root = temp.path;
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const path = join(root, 'i247.yaml');
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), '/.i247/\n/.state/\n');
    git('add', '.gitignore');
    let result = '';
    await runCli(['setup', '--config', path, '--format', 'json'], text => { result += text; });
    expect(JSON.parse(result)).toMatchObject({ localState: [
      { path: '.i247', status: 'ignored' },
      { path: '.i247.snapshot', status: 'missing', pattern: '/.i247.snapshot' },
      { path: '.i247.recovery-original', status: 'missing' },
      { path: '.state', status: 'ignored' },
    ] });
    let human = '';
    await runCli(['setup', '--config', path], text => { human += text; });
    expect(human).toContain('missing; suggested ignore pattern: /.i247.snapshot');
    expect(existsSync(join(root, '.i247'))).toBe(false);
    expect(existsSync(join(root, '.state'))).toBe(false);
    expect(git('ls-files')).toBe('.gitignore\n');
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('');
    await expectIncompleteSetup(path, root);
    const config = { ...configuration(), root };
    coreStore(config).initialize();
    scheduleStore(root).save({});
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('');
    expect(git('ls-files', '--others', '--ignored', '--exclude-standard')).toContain('.state/schedule.json');
    git('add', '-f', '.state/schedule.json');
    const tracked = inspectLocalState(path, root, config);
    expect(tracked).toContainEqual(expect.objectContaining({ path: '.state', status: 'tracked', tracked: ['.state/schedule.json'] }));
    expect(renderLocalState(tracked)).toContain('tracked (.state/schedule.json)');

    config.state.directory = 'custom-state';
    config.delivery.queue.stateDirectory = 'custom-queue';
    config.operational = { driver: 'file', path: '.state/policy.yaml' };
    expect(inspectLocalState(path, root, config)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'custom-state', status: 'missing' }),
      expect.objectContaining({ path: 'custom-queue', status: 'missing' }),
      expect.objectContaining({ path: '.state/policy.yaml', status: 'ignored' }),
    ]));
    config.operational.path = 'tracked-settings.yaml';
    expect(inspectLocalState(path, root, config).map(entry => entry.path)).not.toContain(config.operational.path);
    config.state.directory = join(root, '..', 'external-state');
    config.operational.path = join(root, '..', 'external-policy');
    const external = inspectLocalState(path, root, config);
    expect(external.filter(entry => entry.status === 'external').map(entry => entry.path)).toEqual([
      config.state.directory, `${config.state.directory}.snapshot`, `${config.state.directory}.recovery-original`, config.operational.path,
    ]);
    expect(external.filter(entry => entry.pattern).map(entry => entry.path)).toEqual(['.state', 'custom-queue']);

    symlinkSync(join(root, '..'), join(root, 'linked'));
    config.delivery.queue.stateDirectory = 'linked/queue';
    expect(inspectLocalState(path, root, config)).toContainEqual(expect.objectContaining({ path: 'linked/queue', status: 'unavailable' }));
    config.delivery.queue.stateDirectory = '..';
    expect(inspectLocalState(path, root, config).filter(entry => entry.pattern).map(entry => entry.path)).toEqual(['.state']);
  } finally { temp.remove(); }
});

it('refuses schedule and delivery first writes before creating stageable state', async () => {
  const temp = temporaryDirectory('local-writer-ignore-');
  const root = join(temp.path, 'checkout');
  mkdirSync(root);
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const config = { ...configuration(), root };
  const path = join(root, 'i247.yaml');
  const head = 'a'.repeat(40);
  const step = { pr: 17, issue: 8, sha: head, step: 'fixture' };
  try {
    git('init', '-q');
    config.delivery.queue.stateDirectory = 'custom-queue';
    expect(inspectLocalState(path, root, config)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '.state', status: 'missing' }),
      expect.objectContaining({ path: 'custom-queue', status: 'missing' }),
    ]));
    const schedule = scheduleStore(root);
    expect(schedule.read()).toEqual({});
    expect(() => schedule.lock()).toThrow(/\.state \(missing\)/);
    expect(() => schedule.save({})).toThrow(/\.state \(missing\)/);
    await expect(withDeliveryMarker(config, 17, head, async () => {
      throw new Error('marker callback must not run');
    })).rejects.toThrow(/custom-queue \(missing\)/);
    expect(() => recordDisplacedRun(config, head, 123)).toThrow(/custom-queue \(missing\)/);
    deliveryStep(config, step);
    expect(existsSync(join(root, '.state'))).toBe(false);
    expect(existsSync(join(root, 'custom-queue'))).toBe(false);
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('');

    writeFileSync(join(root, '.gitignore'), '/.state/\n/custom-queue/\n');
    git('add', '.gitignore');
    schedule.lock();
    try { schedule.save({}); } finally { schedule.release(); }
    deliveryStep(config, step);
    recordDisplacedRun(config, head, 123);
    await withDeliveryMarker(config, 17, head, async () => {
      expect(git('ls-files', '--others', '--exclude-standard')).toBe('');
      expect(git('ls-files', '--others', '--ignored', '--exclude-standard')).toMatch(
        /\.state\/logs\/delivery\.jsonl[\s\S]*\.state\/schedule\.json[\s\S]*custom-queue\/17-.*\.delivering[\s\S]*\.ci-retry/,
      );
    });

    config.delivery.queue.stateDirectory = join(temp.path, 'external-queue');
    recordDisplacedRun(config, head, 123);
    await withDeliveryMarker(config, 17, head, async () => {
      expect(existsSync(join(config.delivery.queue.stateDirectory, `${head}-123.ci-retry`))).toBe(true);
      expect(git('ls-files', '--others', '--exclude-standard')).toBe('');
    });
  } finally { temp.remove(); }
});

it('reports the scheduler lock directory from the primary checkout of a worker', () => {
  const temp = temporaryDirectory('local-worktree-ignore-');
  const primary = join(temp.path, 'primary');
  const worker = join(temp.path, 'worker');
  try {
    const git = (...args: string[]) => execFileSync('git', ['-C', primary, ...args], { encoding: 'utf8' });
    mkdirSync(primary);
    git('init', '-q');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture');
    git('worktree', 'add', '-q', '--detach', worker);
    writeFileSync(join(primary, '.gitignore'), '/.state/\n');
    const config = { ...configuration(), root: worker };
    expect(inspectLocalState(join(worker, 'i247.yaml'), worker, config)).toEqual(expect.arrayContaining([
      expect.objectContaining({ root: worker, path: '.state', status: 'missing' }),
      expect.objectContaining({ root: primary, path: '.state', status: 'ignored' }),
    ]));
  } finally { temp.remove(); }
});
