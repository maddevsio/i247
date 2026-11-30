import { execFileSync, spawn, spawnSync } from 'node:child_process';
import * as files from 'node:fs';
import * as paths from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as runtimeInstaller from '../../src/runtime/harness-runtime.js';
import { loadConfig } from '../../src/config/config-file.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { runCli } from '../../src/cli/cli.js';
import * as catalog from '../../src/cli/command-catalog.js';
import { configuration } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFileSync: vi.fn(), spawn: vi.fn(), spawnSync: vi.fn() };
});
vi.mock('node:https', () => ({ get: vi.fn(() => { throw new Error('controlled HTTP unavailable'); }) }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('passes generated smoke argv through the owning CLI parser and real capacity decisions', async () => {
  const temp = temporaryDirectory('smoke-contract-');
  const pending: Promise<void>[] = [];
  const visited: string[] = [];
  const boundary = new Error('controlled GitHub read boundary');
  vi.mocked(execFileSync).mockImplementation(() => { throw boundary; });
  vi.mocked(spawn).mockImplementation(() => { throw new Error('controlled provider unavailable'); });
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  for (const key of ['HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'OPENCODE_DB']) vi.stubEnv(key, temp.path);
  try {
    const config = configuration();
    const path = paths.join(temp.path, 'config.yaml');
    config.harnessSmoke = [{ project: 'example', config: 'config.yaml', issue: 8, pr: 17 }];
    files.writeFileSync(path, stringify(config));
    const output = vi.fn<(text: string) => void>();
    runtimeInstaller.updateRuntime('harness-install', paths.join(temp.path, 'runtime'), path, 'HEAD', (command, args) => {
      if (args[0] === 'rev-parse') return 'a'.repeat(40);
      if (args[0] === 'clone') {
        const source = paths.join(args.at(-1)!, 'src/commands');
        files.mkdirSync(source, { recursive: true });
        files.writeFileSync(paths.join(source, 'commands.json'), JSON.stringify(catalog.commandCatalog));
      }
      if (command === 'node') {
        expect(args[0]).toBe('dist/main.js');
        const argv = args.slice(1);
        const name = argv.at(-1)!;
        visited.push(name);
        if (name === 'task-status' || name === 'pr-status' || name === 'board') {
          // Only the external GitHub process fails: selector parsing and config loading are real.
          expect(() => runCli(argv, output)).toThrow(boundary);
          expect(execFileSync).toHaveBeenCalledWith('gh', expect.any(Array), expect.any(Object));
        } else pending.push(Promise.resolve(runCli(argv, output)));
      }
      return '';
    }, output);
    await Promise.all(pending);
    expect(visited).toEqual(['briefing', 'task-status', 'pr-status', 'capacity', 'board']);
    expect(output).toHaveBeenCalledWith(expect.stringContaining('products'));
    expect(execFileSync).toHaveBeenCalledTimes(4);
  } finally { temp.remove(); }
});

it('runs the real Make/runtime entry in a temporary root and refuses an absent manifest before installation', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  const temp = temporaryDirectory('runtime-wiring-');
  try {
    files.copyFileSync('Makefile', paths.join(temp.path, 'Makefile'));
    for (const name of ['package.json', 'package-lock.json']) files.cpSync(name, paths.join(temp.path, name), { preserveTimestamps: true });
    for (const name of ['src', 'node_modules', 'scripts']) files.symlinkSync(paths.resolve(name), paths.join(temp.path, name));
    const config = paths.join(temp.path, 'config.yaml');
    files.writeFileSync(config, stringify(configuration()));
    const runtime = paths.join(temp.path, 'runtime');
    const result = actual.spawnSync(paths.resolve('bin/i247'), ['harness-install', '--config', config, '--runtime', runtime, '--ref', 'HEAD'], {
      cwd: temp.path, encoding: 'utf8', env: { ...process.env, MAKEFLAGS: '', MFLAGS: '', MAKELEVEL: '' },
    });
    expect(result, result.stderr).toMatchObject({ status: 2, stdout: '' });
    expect(result.stderr).toContain('Configure harnessSmoke entries with project, config, issue and pr');
    expect(files.existsSync(paths.join(runtime, 'current'))).toBe(false);
  } finally { temp.remove(); }
}, 30000);

function smokeUpdateFixture(root: string) {
  const runtime = paths.join(root, 'runtime');
  const current = paths.join(runtime, 'current');
  const configPath = paths.join(root, 'config.yaml');
  const smokePath = paths.join(root, 'smoke.yaml');
  const config = configuration();
  config.root = '.';
  config.context = {};
  files.writeFileSync(smokePath, stringify(config));
  config.harnessSmoke = [{ project: config.id, config: 'smoke.yaml', issue: 8, pr: 17 }];
  files.writeFileSync(configPath, stringify(config));
  const active = paths.join(runtime, 'release-active');
  files.mkdirSync(paths.join(active, 'dist/commands'), { recursive: true });
  files.writeFileSync(paths.join(active, 'dist/commands/commands.json'), JSON.stringify(catalog.commandCatalog));
  files.symlinkSync(active, current);
  return { runtime, current, active, configPath, smokePath };
}

it('refuses smoke state owned by another config before running any release commands', () => {
  const temp = temporaryDirectory('smoke-owner-');
  try {
    const { runtime, current, active, configPath, smokePath } = smokeUpdateFixture(temp.path);
    vi.mocked(spawnSync).mockReturnValue({ status: 0 } as ReturnType<typeof spawnSync>);
    coreStore(loadConfig(configPath)).initialize();
    const run = vi.fn();

    expect(() => runtimeInstaller.updateRuntime('harness-update', runtime, configPath, 'HEAD', run))
      .toThrow(`Smoke briefing preflight failed for --config "${smokePath}": Selected configuration belongs to another installation store`);
    expect(run).not.toHaveBeenCalled();
    expect(files.readlinkSync(current)).toBe(active);
    expect(files.readdirSync(runtime).sort()).toEqual(['current', 'release-active']);
  } finally { temp.remove(); }
});

it.each([
  ['refused: Selected configuration belongs to another workflow installation. Choose a dedicated state.directory.',
    'Selected configuration belongs to another workflow installation. Choose a dedicated state.directory.'],
  ['refused: token=private', 'inspect the selected config and run the read-only command directly for details'],
  [undefined, 'inspect the selected config and run the read-only command directly for details'],
])('reports only a safe smoke subprocess diagnostic', (stderr, reason) => {
  const temp = temporaryDirectory('smoke-failure-');
  try {
    const { runtime, current, active, configPath, smokePath } = smokeUpdateFixture(temp.path);
    vi.mocked(spawnSync).mockReturnValue({ status: 2, stderr, stdout: 'private' } as ReturnType<typeof spawnSync>);
    const run: typeof runtimeInstaller.runtimeCommand = (command, args, cwd, env, failure) => {
      if (command === 'node') return runtimeInstaller.runtimeCommand(command, args, cwd, env, failure);
      if (args[0] === 'rev-parse') return 'a'.repeat(40);
      if (args[0] === 'clone') files.cpSync(paths.join(active, 'dist'), paths.join(args.at(-1)!, 'dist'), { recursive: true });
      return '';
    };
    expect(() => runtimeInstaller.updateRuntime('harness-update', runtime, configPath, 'HEAD', run))
      .toThrow(new Error(`Smoke briefing failed for --config "${smokePath}": ${reason}`));
    expect(files.readlinkSync(current)).toBe(active);
  } finally { temp.remove(); }
});
