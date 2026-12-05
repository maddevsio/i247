import { execFileSync } from 'node:child_process';
import { existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { coreStore } from '../../src/config/state/core-store.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { inspectLocalState, renderLocalState } from '../../src/onboarding/local-state.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { runCli } from '../../src/cli/cli.js';

it('reports ignore coverage before initial writes and catches files outside the reported directories', async () => {
  const temp = temporaryDirectory('local-ignore-');
  const root = temp.path;
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  const path = join(root, 'i247.yaml');
  try {
    git('init', '-q');
    writeFileSync(join(root, '.gitignore'), '/.i247/\n/.state/\n');
    git('add', '.gitignore');
    let result = '';
    await runCli(['hello', '--config', path, '--format', 'json'], text => { result += text; });
    expect(JSON.parse(result)).toMatchObject({ localState: [
      { path: '.i247', status: 'ignored' },
      { path: '.i247.snapshot', status: 'missing', pattern: '/.i247.snapshot' },
      { path: '.i247.recovery-original', status: 'missing' },
      { path: '.state', status: 'ignored' },
    ] });
    expect(existsSync(join(root, '.i247'))).toBe(false);
    expect(existsSync(join(root, '.state'))).toBe(false);
    expect(git('ls-files')).toBe('.gitignore\n');
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('');
    const config = { ...configuration(), root };
    coreStore(config).initialize();
    scheduleStore(root).save({});
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('');
    expect(git('ls-files', '--others', '--ignored', '--exclude-standard')).toContain('.state/schedule.json');
    writeFileSync(join(root, 'escaped-local-artifact'), 'fixture');
    expect(git('ls-files', '--others', '--exclude-standard')).toBe('escaped-local-artifact\n');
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
