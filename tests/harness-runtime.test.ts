import { mkdirSync, writeFileSync, readlinkSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runtimeCommand, runtimeRoot, updateRuntime } from '../src/harness-runtime.js';
import { spawnSync } from 'node:child_process';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('bounds process failures and resolves configurable runtime paths', () => {
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'ok' } as ReturnType<typeof spawnSync>);
  expect(runtimeCommand('git', [], '/tmp', {})).toBe('ok');
  for (const result of [{ status: 1 }, { error: new Error('spawn') }]) {
    vi.mocked(spawnSync).mockReturnValue(result as ReturnType<typeof spawnSync>);
    expect(() => runtimeCommand('git', ['clone'], '/tmp', {})).toThrow('Runtime command failed');
  }
  vi.stubEnv('HARNESS_RUNTIME', '/tmp/controlled-runtime');
  expect(runtimeRoot()).toBe('/tmp/controlled-runtime');
  vi.unstubAllEnvs();
  expect(runtimeRoot()).toContain('project-24-7/runtime');
});

it('installs isolated candidates, preserves current on failures and restores previous across restarts', () => {
  const temp = temporaryDirectory('runtime-');
  const root = join(temp.path, 'runtime');
  const config = join(temp.path, 'config.yaml');
  const source = `version: 1\nprojects:\n  sample:\n    root: .\n    context: {}\nprofiles:\n  default: {provider: codex, model: test}\nroles:\n  coordinator: {profile: default, permissions: []}\ntopology: {coordinator: coordinator, observers: []}\n`;
  const manifest = '\nharnessSmoke:\n  - {project: sample, config: config.yaml, issue: 133, pr: 1}\n';
  const log = vi.fn();
  const calls: string[][] = [];
  let board = false;
  let fail = '';
  const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    calls.push([command, ...args]);
    if (args.includes(fail)) throw new Error('controlled failure');
    if (args[0] === 'rev-parse') return 'a'.repeat(40);
    if (args[0] === 'clone') {
      mkdirSync(join(cwd === process.cwd() ? args.at(-1)! : cwd, 'src'));
      writeFileSync(join(args.at(-1)!, 'src/commands.json'), JSON.stringify(['briefing', 'task-status', 'pr-status', 'capacity', ...(board ? ['board'] : [])].map(name => ({ name }))));
    }
    if (command === 'node') expect(env.XDG_CACHE_HOME).toBe(join(cwd, '.smoke'));
    return '';
  };
  try {
    expect(() => updateRuntime('bad', root, config, 'HEAD', run, log)).toThrow('Unknown runtime');
    expect(() => updateRuntime('harness-rollback', root, config, '', run, log)).toThrow('No previous');
    writeFileSync(config, source);
    expect(() => updateRuntime('harness-install', root, config, 'HEAD', run, log)).toThrow('Configure harnessSmoke');
    writeFileSync(config, source + manifest);
    updateRuntime('harness-install', root, config, 'HEAD', run, log);
    const first = readlinkSync(join(root, 'current'));
    expect(log).toHaveBeenCalledWith('board: not provided by this revision');
    fail = 'task-status';
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('controlled failure');
    expect(readlinkSync(join(root, 'current'))).toBe(first);
    fail = '';
    board = true;
    updateRuntime('harness-update', root, config, 'HEAD', run, log);
    expect(calls.some(call => call.includes('board'))).toBe(true);
    const second = readlinkSync(join(root, 'current'));
    expect(second).not.toBe(first);
    updateRuntime('harness-rollback', root, config, '', run, log);
    expect(readlinkSync(join(root, 'current'))).toBe(first);
    expect(readlinkSync(join(root, 'previous'))).toBe(second);
    rmSync(join(root, 'current'));
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    updateRuntime('harness-rollback', root, config, '', run);
    expect(process.stdout.write).toHaveBeenCalledWith(expect.stringContaining('Runtime restored'));
    rmSync(join(root, 'current'));
    symlinkSync(first, join(root, 'current'));
    const invalidSha = () => 'invalid';
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', invalidSha, log)).toThrow('full commit SHA');
    writeFileSync(config, source + manifest.replace('project: sample', 'project: absent'));
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('configured project');
    writeFileSync(config, source + manifest + '\ncapacitySource: {command: [no], cwd: ., cacheFile: cache}\n');
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('built-in');
    writeFileSync(config, source + manifest);
    const missing = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
      const output = run(command, args, cwd, env);
      if (args[0] === 'clone') writeFileSync(join(args.at(-1)!, 'src/commands.json'), '[]');
      return output;
    };
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', missing, log)).toThrow('Smoke command unavailable');
    expect(existsSync(join(root, '.update-lock'))).toBe(false);
    mkdirSync(join(root, '.update-lock'));
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow();
  } finally { temp.remove(); }
});
