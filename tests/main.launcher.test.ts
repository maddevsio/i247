import { loopSchedules } from '../src/schedules/schedule-loop.js';
import { scheduleFixture } from './fixtures/schedule-fixture.js';
import * as fs from 'node:fs';
import * as child from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { temporaryDirectory } from './fixtures/temp-directory.js';

const buildPath = resolve('bin/build.mjs');
const launcherPath = resolve('bin/i247.mjs');
import { run, sourceStamp, savedStamp, lockHash, requireCleanPrimary } from '../bin/launcher-state.mjs';
import { build } from '../bin/build.mjs';
import { prepare } from '../bin/i247.mjs';
vi.mock('node:child_process');
vi.mock('node:fs', async original => ({ ...await original<typeof fs>() }));
let temp: ReturnType<typeof temporaryDirectory>;
let commands: string[][];
beforeEach(() => {
  temp = temporaryDirectory('launcher-');
  fs.mkdirSync(join(temp.path, '.git'));
  fs.writeFileSync(join(temp.path, 'package-lock.json'), '{}');
  commands = [];
  vi.spyOn(child, 'spawnSync').mockImplementation((command, args) => {
    const parameters = args as string[];
    commands.push([String(command), ...parameters]);
    let stdout = '';
    if (parameters[0] === 'rev-parse') stdout = 'a'.repeat(40);
    if (parameters[0] === '--experimental-strip-types') {
      fs.mkdirSync(join(temp.path, 'node_modules'), { recursive: true });
      fs.writeFileSync(join(temp.path, 'node_modules/.package-lock.json'), '{}');
      fs.mkdirSync(join(temp.path, '.state'), { recursive: true });
      fs.writeFileSync(join(temp.path, '.state/dependencies-installed.json'), JSON.stringify(lockHash(temp.path)));
    }
    if (parameters[0] === 'node_modules/typescript/bin/tsc') {
      const output = join(temp.path, '.i247-build-output');
      fs.mkdirSync(output, { recursive: true });
      fs.writeFileSync(join(output, 'main.js'), '// compiled');
    }
    return { status: 0, stdout } as ReturnType<typeof child.spawnSync>;
  });
});
afterEach(() => { vi.restoreAllMocks(); temp.remove(); });

it('binds builds to HEAD, binary dirty content, and untracked file names/content', () => {
  const clean = sourceStamp(temp.path);
  fs.writeFileSync(join(temp.path, 'untracked'), 'one');
  vi.mocked(child.spawnSync).mockImplementation((_command, args) => {
    const first = (args as string[])[0];
    return { status: 0, stdout: first === 'ls-files' ? 'untracked\0' : 'changed' } as ReturnType<typeof child.spawnSync>;
  });
  const dirty = sourceStamp(temp.path);
  expect(dirty).not.toEqual(clean);
  fs.writeFileSync(join(temp.path, 'untracked'), 'two');
  expect(sourceStamp(temp.path)).not.toEqual(dirty);
});

it('refuses failed and unavailable commands and malformed saved stamps', () => {
  const path = join(temp.path, 'stamp');
  expect(savedStamp(path)).toBeNull();
  fs.writeFileSync(path, 'bad');
  expect(() => savedStamp(path)).toThrow();
  for (const result of [{ status: 1 }, { status: null, error: new Error('failed') }]) {
    vi.mocked(child.spawnSync).mockReturnValue(result as ReturnType<typeof child.spawnSync>);
    expect(() => run(temp.path, 'git', ['status'])).toThrow('Launcher command failed');
  }
});

it('checks dependencies once per lock hash and rebuilds stale output, preserving reports', () => {
  const report = join(temp.path, 'dist/code-quality');
  fs.mkdirSync(report, { recursive: true });
  fs.writeFileSync(join(temp.path, 'dist/obsolete.js'), 'stale');
  prepare(temp.path);
  expect(fs.existsSync(join(temp.path, 'dist/obsolete.js'))).toBe(false);
  expect(fs.existsSync(report)).toBe(true);
  const installs = () => commands.filter(args => args.includes('--experimental-strip-types'));
  expect(installs()).toHaveLength(1);
  expect(installs()[0].at(-1)).toBe('setup');
  commands = [];
  prepare(temp.path);
  expect(installs()).toHaveLength(0);
  expect(commands.some(args => args.includes('--outDir'))).toBe(false);
  const previous = lockHash(temp.path);
  fs.writeFileSync(join(temp.path, 'package-lock.json'), '{"changed":true}');
  expect(lockHash(temp.path)).not.toBe(previous);
  prepare(temp.path);
  expect(installs()[0].at(-1)).toBe('setup');
  fs.rmSync(join(temp.path, 'node_modules/.package-lock.json'));
  prepare(temp.path);
  expect(installs()).toHaveLength(2);
  fs.rmSync(join(temp.path, 'dist/main.js'));
  prepare(temp.path);
  expect(fs.existsSync(join(temp.path, 'dist/main.js'))).toBe(true);
});

it('reuses a current build and recompiles when compiled main is missing', () => {
  build(temp.path);
  commands = [];
  build(temp.path);
  expect(commands.some(args => args.includes('--outDir'))).toBe(false);
  expect(fs.existsSync(join(temp.path, '.state/build.lock'))).toBe(false);
  fs.rmSync(join(temp.path, 'dist/main.js'));
  build(temp.path);
  expect(commands.filter(args => args.includes('--outDir'))).toHaveLength(1);
});

it('uses shipped dist outside a checkout and refuses incomplete packages', () => {
  fs.rmSync(join(temp.path, '.git'), { recursive: true });
  expect(() => prepare(temp.path)).toThrow('missing compiled');
  installedMain('// package');
  prepare(temp.path);
  expect(commands).toEqual([]);
});

it('never stamps a failed or changing build and releases its lock', () => {
  const original = vi.mocked(child.spawnSync).getMockImplementation()!;
  vi.mocked(child.spawnSync).mockImplementation((...args) => {
    const result = original(...args);
    if ((args[1] as string[])[0] === 'node_modules/typescript/bin/tsc') return { status: 1 } as ReturnType<typeof child.spawnSync>;
    return result;
  });
  expect(() => build(temp.path)).toThrow('Launcher command failed');
  expect(fs.existsSync(join(temp.path, '.state/build.lock'))).toBe(false);
  let head = 0;
  vi.mocked(child.spawnSync).mockImplementation((...args) => {
    if ((args[1] as string[])[0] === 'rev-parse') return { status: 0, stdout: String(head++) } as ReturnType<typeof child.spawnSync>;
    return original(...args);
  });
  expect(() => build(temp.path)).toThrow('Sources changed');
  expect(fs.existsSync(join(temp.path, 'dist/.build-stamp.json'))).toBe(false);
  fs.mkdirSync(join(temp.path, '.state/build.lock'));
  vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(180000);
  expect(() => build(temp.path)).toThrow('Timed out waiting for build lock');
  expect(fs.existsSync(join(temp.path, '.state/build.lock'))).toBe(true);
});

it('preserves non-contention lock errors', () => {
  const lockError = Object.assign(new Error('permission denied'), { code: 'EACCES' });
  vi.spyOn(fs, 'mkdirSync').mockReturnValueOnce(undefined).mockImplementationOnce(() => { throw lockError; });
  expect(() => build(temp.path)).toThrow('permission denied');
});

it.each(['fresh', 'stale', 'missing main', 'quiet'])('rechecks the completed build after waiting: %s', scenario => {
  build(temp.path);
  commands = [];
  const lock = join(temp.path, '.state/build.lock');
  fs.mkdirSync(lock);
  const quiet = process.env.I247_QUIET_PROGRESS;
  process.env.I247_QUIET_PROGRESS = scenario === 'quiet' ? '1' : '0';
  const progress = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const pause = vi.spyOn(Atomics, 'wait').mockImplementationOnce(() => 'timed-out').mockImplementation(() => {
    fs.rmSync(lock, { recursive: true });
    if (scenario === 'stale') fs.rmSync(join(temp.path, 'dist/.build-stamp.json'));
    if (scenario === 'missing main') fs.rmSync(join(temp.path, 'dist/main.js'));
    return 'timed-out';
  });
  try {
    build(temp.path);
    expect(pause).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenCalledTimes(scenario === 'quiet' ? 0 : 1);
    expect(commands.some(args => args.includes('--outDir'))).toBe(['stale', 'missing main'].includes(scenario));
    expect(fs.existsSync(lock)).toBe(false);
  } finally {
    if (quiet === undefined) delete process.env.I247_QUIET_PROGRESS; else process.env.I247_QUIET_PROGRESS = quiet;
  }
});

it('runs the build executable through the same guarded builder', async () => {
  const argv = process.argv;
  const cwd = process.cwd();
  try {
    process.argv = [process.execPath, buildPath];
    process.chdir(temp.path);
    vi.resetModules();
    await import(pathToFileURL(buildPath).href);
    expect(fs.existsSync(join(temp.path, 'dist/.build-stamp.json'))).toBe(true);
  } finally { process.argv = argv; process.chdir(cwd); }
});

it.each([{ args: [] }, { args: ['--quiet'] }, { args: ['--config', '/target/config.yaml'] }])('launches compiled main with source maps and caller arguments %j', async ({ args }) => {
  const argv = process.argv;
  const invoked = process.env.I247_INVOKED_LAUNCHER;
  const quiet = process.env.I247_QUIET_PROGRESS;
  const maps = process.sourceMapsEnabled;
  const original = fs.existsSync;
  vi.spyOn(fs, 'existsSync').mockImplementation(path => String(path) === resolve('.git') ? false : original(path));
  vi.doMock('../dist/main.js', () => ({}));
  try {
    process.argv = [process.execPath, launcherPath, ...args];
    vi.resetModules();
    await import(pathToFileURL(launcherPath).href);
    expect(process.sourceMapsEnabled).toBe(true);
    expect(process.argv).toEqual([process.execPath, resolve('dist/main.js'), '--default-config', resolve('config/i247.yaml'), ...args]);
    expect(process.env.I247_INVOKED_LAUNCHER).toBe(launcherPath);
  } finally {
    process.argv = argv;
    process.setSourceMapsEnabled(maps);
    if (invoked === undefined) delete process.env.I247_INVOKED_LAUNCHER; else process.env.I247_INVOKED_LAUNCHER = invoked;
    if (quiet === undefined) delete process.env.I247_QUIET_PROGRESS; else process.env.I247_QUIET_PROGRESS = quiet;
    vi.doUnmock('../dist/main.js');
  }
});

it('reads installed verified releases without setup or build and hints how to repair incomplete ones', () => {
  fs.writeFileSync(join(temp.path, '.verified-runtime.json'), '{}');
  expect(() => prepare(temp.path, '/target/config.yaml')).toThrow('harness-install --config /target/config.yaml --runtime');
  installedMain('// installed briefing');
  expect(() => prepare(temp.path)).toThrow('Incomplete verified runtime');
  fs.mkdirSync(join(temp.path, 'node_modules'));
  fs.writeFileSync(join(temp.path, 'node_modules/.package-lock.json'), '{}');
  prepare(temp.path);
  expect(commands).toEqual([]);
  expect(fs.existsSync(join(temp.path, '.state'))).toBe(false);
});

function installedMain(contents: string) {
  fs.mkdirSync(join(temp.path, 'dist'), { recursive: true });
  fs.writeFileSync(join(temp.path, 'dist/main.js'), contents);
}

it('rebuilds after a revision bump inside a minimal-PATH loop pass using absolute node', async () => {
  const { config, directory } = scheduleFixture();
  vi.useFakeTimers();
  vi.stubEnv('PATH', '/usr/bin:/bin');
  const original = vi.mocked(child.spawnSync).getMockImplementation()!;
  let revision = 'a'.repeat(40);
  vi.mocked(child.spawnSync).mockImplementation((...args) => {
    const [command, parameters] = args;
    if (command === 'node') throw new Error('spawnSync node ENOENT');
    if (parameters?.[0] === 'rev-parse') return { status: 0, stdout: revision } as ReturnType<typeof child.spawnSync>;
    return original(...args);
  });
  prepare(temp.path);
  commands = [];
  revision = 'b'.repeat(40);
  config.projects.example.sensors!.load.command = ['node', 'bin/i247', 'sense'];
  vi.mocked(child.execFileSync).mockImplementation(command => {
    expect(command).toBe(process.execPath);
    prepare(temp.path);
    return JSON.stringify({ value: 2 });
  });
  const report = vi.fn(() => { process.emit('SIGTERM'); });
  try {
    await loopSchedules(config, 'example', report);
    expect(report).toHaveBeenCalledOnce();
    expect(commands.filter(args => args.includes('--outDir'))).toEqual([
      [process.execPath, 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', join(temp.path, '.i247-build-output')],
    ]);
    expect(savedStamp(join(temp.path, 'dist/.build-stamp.json')).sha).toBe(revision);
  } finally { vi.useRealTimers(); vi.unstubAllEnvs(); directory.remove(); }
});


it('keeps a complete briefing on stdout after one rebuild-wait line on stderr', async () => {
  const { runCli } = await import('../src/cli/cli.js');
  const { scopedConfigFile } = await import('./fixtures/fixture.js');
  const config = scopedConfigFile();
  const args = ['briefing', '--config', config.path, '--project', 'example', '--role', 'implementer'];
  let expected = '';
  runCli(args, value => { expected = value; });
  prepare(temp.path);
  fs.rmSync(join(temp.path, 'dist/.build-stamp.json'));
  const lock = join(temp.path, '.state/build.lock');
  fs.mkdirSync(lock);
  const quiet = process.env.I247_QUIET_PROGRESS;
  process.env.I247_QUIET_PROGRESS = '0';
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  vi.spyOn(Atomics, 'wait').mockImplementationOnce(() => 'timed-out').mockImplementation(() => {
    fs.rmSync(lock, { recursive: true });
    return 'timed-out';
  });
  try {
    prepare(temp.path);
    expect(stdout).not.toHaveBeenCalled();
    runCli(args, value => { process.stdout.write(value); });
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(stderr.mock.calls[0][0]).toMatch(/^build: waiting on .+ \(up to 3 minutes\)\n$/);
    expect(stdout.mock.calls.map(call => call[0]).join('')).toBe(expected);
    expect(Buffer.byteLength(expected)).toBeLessThanOrEqual(4096);
  } finally {
    if (quiet === undefined) delete process.env.I247_QUIET_PROGRESS; else process.env.I247_QUIET_PROGRESS = quiet;
  }
});

it('refuses dirty tracked primary build inputs before compiling and names every file', () => {
  const original = vi.mocked(child.spawnSync).getMockImplementation()!;
  vi.mocked(child.spawnSync).mockImplementation((...args) => {
    if (args[1]?.[0] === 'status') return { status: 0, stdout: ' M src/task/task-candidate.ts\nM  tsconfig.build.json\n' } as ReturnType<typeof child.spawnSync>;
    return original(...args);
  });
  expect(() => prepare(temp.path)).toThrow('primary checkout has uncommitted changes in src/task/task-candidate.ts, tsconfig.build.json; a worker may be writing outside its worktree');
  expect(() => prepare(temp.path)).toThrow('Inspect the edits; preserve legitimate work by committing, stashing, or moving it to your linked worktree, then retry when the primary checkout is clean.');
  expect(() => prepare(temp.path)).toThrow('If git pull is updating the checkout, wait for it to finish and retry.');
  expect(commands.some(args => args.includes('--outDir'))).toBe(false);
  expect(fs.existsSync(join(temp.path, '.state/build.lock'))).toBe(false);
  expect(child.spawnSync).toHaveBeenCalledWith('git', ['status', '--porcelain', '--untracked-files=no', '--', 'src', 'bin', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json'], expect.objectContaining({ cwd: temp.path }));
});

it('builds clean primary sources with ignored launcher state and skips status in linked worktrees', () => {
  fs.mkdirSync(join(temp.path, '.state'));
  fs.writeFileSync(join(temp.path, '.state/local'), 'runtime state');
  build(temp.path);
  expect(commands.filter(args => args[1] === 'status')).toHaveLength(1);
  expect(commands.filter(args => args.includes('--outDir'))).toHaveLength(1);
  fs.rmSync(join(temp.path, '.git'), { recursive: true });
  requireCleanPrimary(temp.path);
  fs.writeFileSync(join(temp.path, '.git'), 'gitdir: /primary/.git/worktrees/worker');
  fs.rmSync(join(temp.path, 'dist/main.js'));
  commands = [];
  build(temp.path);
  expect(commands.some(args => args[1] === 'status')).toBe(false);
  expect(commands.filter(args => args.includes('--outDir'))).toHaveLength(1);
});
