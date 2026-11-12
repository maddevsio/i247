import { mkdirSync, writeFileSync, readlinkSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runtimeCommand, runtimeRoot, updateRuntime } from '../src/harness-runtime.js';
import { spawnSync } from 'node:child_process';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, renameSync: vi.fn(actual.renameSync), rmSync: vi.fn(actual.rmSync) };
});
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

it('installs isolated candidates, preserves current on failures and restores previous across restarts', async () => {
  const actualFs = await vi.importActual<typeof fs>('node:fs');
  const temp = temporaryDirectory('runtime-');
  const root = join(temp.path, 'runtime');
  const config = join(temp.path, 'config.yaml');
  const source = `version: 1\nprojects:\n  'project-24-7':\n    root: .\n    context: {}\nprofiles:\n  default: {provider: codex, model: test}\nroles:\n  coordinator: {profile: default, permissions: []}\ntopology: {coordinator: coordinator, observers: []}\n`;
  const manifest = '\nharnessSmoke:\n  - {project: project-24-7, config: config.yaml, issue: 133, pr: 1}\n';
  const log = vi.fn();
  const calls: string[][] = [];
  let board = false;
  let fail = '';
  const passed = { owner: 'implementer', decisions: [{ scope: 'REVIEW', purpose: 'review', decision: { verdict: 'passed' } }],
    rows: [{ id: 'RESULT', verdict: 'passed' }, { id: 'CI', verdict: 'passed' }] };
  let baseline: Omit<typeof passed, 'decisions'> & { decisions: { scope: string; purpose: string; decision: { verdict: string } | null }[] } = passed;
  let candidate: unknown = null;

  const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    calls.push([command, ...args]);
    if (args.includes(fail)) throw new Error('controlled failure');
    if (args[0] === 'rev-parse') return 'a'.repeat(40);
    if (args[0] === 'clone') {
      mkdirSync(join(cwd === process.cwd() ? args.at(-1)! : cwd, 'src'));
      writeFileSync(join(args.at(-1)!, 'src/commands.json'), JSON.stringify(['briefing', 'task-status', 'pr-status', 'capacity', ...(board ? ['board'] : [])].map(name => ({ name }))));
    }
    if (command === 'node') {
      expect(env.XDG_CACHE_HOME).toMatch(/release-.*\/\.smoke$/);
      expect(args).toContain('--format');
      expect(args).toContain('json');
      const active = existsSync(join(root, 'current')) && cwd === readlinkSync(join(root, 'current'));
      return JSON.stringify(active ? baseline : candidate);
    }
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
    expect(JSON.parse(actualFs.readFileSync(join(first, '.verified-runtime.json'), 'utf8'))).toEqual({ sha: 'a'.repeat(40) });
    expect(log).toHaveBeenCalledWith('board: not provided by this revision');
    // Stable passed facts must survive, even if their rows disappear altogether.
    for (const changed of [
      { ...passed, decisions: [{ ...passed.decisions[0], decision: null }] },
      { ...passed, decisions: [] },
      { ...passed, decisions: [{ ...passed.decisions[0], decision: { verdict: 'failed' } }] },
      { ...passed, rows: [{ id: 'RESULT', verdict: 'unknown' }] },
      { ...passed, rows: [{ id: 'RESULT', verdict: 'passed' }] },
      { ...passed, rows: [{ id: 'RESULT', verdict: 'passed' }, { id: 'CI', verdict: 'failed' }] },
      { ...passed, owner: 'Unknown — no canonical owner' },
      { ...passed, owner: 'another implementer' },
    ]) {
      candidate = changed;
      expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow(/Smoke regression: project-24-7 issue #133 (task-status|pr-status)\./);
      expect(readlinkSync(join(root, 'current'))).toBe(first);
      expect(existsSync(join(root, 'previous'))).toBe(false);
      expect(actualFs.readdirSync(root)).toEqual(['current', first.split('/').at(-1)]);
    }
    for (const malformed of [null, { owner: 'ok', decisions: 'invalid' }]) {
      candidate = malformed;
      expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow();
      expect(readlinkSync(join(root, 'current'))).toBe(first);
    }
    candidate = passed;
    baseline = { owner: 'Unassigned', decisions: [{ ...passed.decisions[0], decision: { verdict: 'unknown' } }], rows: [{ id: 'RESULT', verdict: 'failed' }] };
    updateRuntime('harness-update', root, config, 'HEAD', run, log);
    updateRuntime('harness-rollback', root, config, '', run, log);
    baseline = { ...baseline, owner: '❔ unknown', decisions: [{ ...passed.decisions[0], decision: null }] };
    updateRuntime('harness-update', root, config, 'HEAD', run, log);
    updateRuntime('harness-rollback', root, config, '', run, log);
    baseline = passed;
    candidate = { ...passed, reason: 'new wording', next: 'new guidance', rows: passed.rows.map(row => ({ ...row, status: 'different wording' })) };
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
    writeFileSync(config, source + manifest.replace('project: project-24-7', 'project: absent'));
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
    const before = readlinkSync(join(root, 'current'));
    const oldPrevious = readlinkSync(join(root, 'previous'));
    const rename = actualFs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === join(root, 'current')) throw new Error('activation unavailable');
      return rename(from, to);
    });
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('activation unavailable');
    expect(readlinkSync(join(root, 'current'))).toBe(before);
    expect(readlinkSync(join(root, 'previous'))).toBe(oldPrevious);
    renameSpy.mockRestore();
    for (const failure of ['previous', 'journal', 'report', 'lock']) {
      const prior = readlinkSync(join(root, 'current'));
      const remove = actualFs.rmSync;
      const renameFault = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (failure === 'previous' && to === join(root, 'previous')) throw new Error('post activation');
        return rename(from, to);
      });
      const removeFault = vi.spyOn(fs, 'rmSync').mockImplementation((path, options) => {
        if ((failure === 'journal' && path === join(root, 'activation.json')) || (failure === 'lock' && path === join(root, '.update-lock'))) throw new Error('post activation');
        return remove(path, options);
      });
      const reporting = (line: string) => { if (failure === 'report' && line.startsWith('Runtime verified:')) throw new Error('post activation'); log(line); };
      expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, reporting)).toThrow('post activation');
      const committed = readlinkSync(join(root, 'current'));
      expect({ failure, committed }).not.toEqual({ failure, committed: prior });
      expect(existsSync(committed)).toBe(true);
      renameFault.mockRestore();
      removeFault.mockRestore();
      if (failure === 'lock') rmSync(join(root, '.update-lock'), { recursive: true });
      // A fresh invocation recovers persisted state, then rollback uses the right release.
      updateRuntime('harness-rollback', root, config, '', run, log);
      expect(readlinkSync(join(root, 'current'))).toBe(prior);
      expect(readlinkSync(join(root, 'previous'))).toBe(committed);
      expect(existsSync(committed)).toBe(true);
    }
    let preserved = '';
    const moved = (line: string) => {
      if (!line.startsWith('Runtime verified:')) return;
      preserved = readlinkSync(join(root, 'current'));
      rmSync(join(root, 'previous'));
      symlinkSync(preserved, join(root, 'previous'));
      rmSync(join(root, 'current'));
      symlinkSync(first, join(root, 'current'));
      throw new Error('report observed another active pointer');
    };
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, moved)).toThrow('another active pointer');
    expect(existsSync(preserved)).toBe(true);
    expect(existsSync(join(root, '.update-lock'))).toBe(false);
    mkdirSync(join(root, '.update-lock'));
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow();
  } finally { temp.remove(); }
});
