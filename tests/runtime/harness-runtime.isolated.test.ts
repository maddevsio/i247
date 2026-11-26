import { z } from 'zod';
import { assertBudget } from '../fixtures/github-budget.js';
import { mkdirSync, writeFileSync, readlinkSync, existsSync, rmSync, symlinkSync } from 'node:fs';

import * as fs from 'node:fs';

import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { runtimeCommand, runtimeRoot, updateRuntime } from '../../src/runtime/harness-runtime.js';

import { prepareRuntimeState } from '../../src/runtime/prepare-runtime-state.js';

import { spawnSync } from 'node:child_process';

import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', { spy: true });

vi.mock('node:child_process');

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it('bounds process failures and resolves configurable runtime paths', () => {
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: 'ok' } as ReturnType<typeof spawnSync>);
  expect(runtimeCommand('git', [], '/tmp', {})).toBe('ok');
  vi.mocked(fs.existsSync).mockReturnValueOnce(true);
  expect(runtimeCommand('npm', ['ci'], '/tmp', {})).toBe('ok');
  expect(vi.mocked(spawnSync).mock.lastCall?.[1]).toContainEqual(expect.stringMatching(/progress-process-main\.js$/));
  vi.stubEnv('I247_QUIET_PROGRESS', '1');
  vi.mocked(fs.existsSync).mockReturnValueOnce(false);
  expect(runtimeCommand('npm', ['ci'], '/tmp', {})).toBe('ok');
  expect(vi.mocked(spawnSync).mock.lastCall?.[1]).toContainEqual(expect.stringMatching(/progress-process-main\.ts$/));
  vi.unstubAllEnvs();
  for (const result of [{ status: 1 }, { error: new Error('spawn') }]) {
    vi.mocked(spawnSync).mockReturnValue(result as ReturnType<typeof spawnSync>);
    expect(() => runtimeCommand('git', ['clone'], '/tmp', {})).toThrow('Runtime command failed');
  }
  vi.stubEnv('HARNESS_RUNTIME', '/tmp/controlled-runtime');
  expect(runtimeRoot()).toBe('/tmp/controlled-runtime');
});
it('reports an unavailable migration subprocess without activating the prepared release', () => {
  const temp = temporaryDirectory('prepared-runtime-');
  try {
    const release = join(temp.path, 'dist', 'runtime');
    mkdirSync(release, { recursive: true });
    writeFileSync(join(release, 'prepare-runtime-state-main.js'), '');
    const run = () => { throw new Error('subprocess did not start'); };
    expect(() => prepareRuntimeState(temp.path, 'selected.yaml', run)).toThrow('Workflow SQLite migration failed');
  } finally { temp.remove(); }
});

it('installs isolated candidates, preserves current on failures and restores previous across restarts', async () => {
  const actualFs = await vi.importActual<typeof fs>('node:fs');
  const context = runtimeScenario(actualFs);
  try {
    const first = installRuntimeScenario(context);
    checkRuntimeRegressions(context, first);
    checkRuntimeTransitions(context, first);
    checkRuntimeConfiguration(context);
    checkRuntimeActivation(context);
    checkRuntimePointers(context, first);
  } finally { context.temp.remove(); }
});

it('refuses a public SHA that resolves to another commit before cloning', async () => {
  const actualFs = await vi.importActual<typeof fs>('node:fs');
  const { root, config, run, log, calls, temp, source, manifest } = runtimeScenario(actualFs);
  try {
    writeFileSync(config, source + manifest);
    expect(() => updateRuntime('update', root, config, 'b'.repeat(40), run, log)).toThrow('exact commit SHA');
    expect(calls).toEqual([['git', 'rev-parse', '--verify', `${'b'.repeat(40)}^{commit}`]]);
    expect(existsSync(join(root, 'current'))).toBe(false);
    updateRuntime('update', root, config, 'a'.repeat(40), run, log);
    expect(existsSync(join(root, 'current'))).toBe(true);
  } finally { temp.remove(); }
});

it.each(['flat-current', 'flat-release'])('updates across catalog layouts: %s', async layout => {
  const actualFs = await vi.importActual<typeof fs>('node:fs');
  const context = runtimeScenario(actualFs);
  const flatten = (revision: string) => actualFs.renameSync(join(revision, 'src/commands/commands.json'), join(revision, 'src/commands.json'));
  try {
    const first = installRuntimeScenario(context);
    if (layout === 'flat-current') {
      flatten(first);
      const filename = join(first, 'src/commands.json');
      const commands = commandDefinitions.parse(JSON.parse(actualFs.readFileSync(filename, 'utf8')));
      actualFs.writeFileSync(filename, JSON.stringify(commands.map(command => ({ ...command, inputs: '--project id' }))));
    }
    context.scenarioState.candidate = context.passed;
    const observed: string[] = [];
    const run: typeof runtimeCommand = (command, args, cwd, env) => {
      const result = context.run(command, args, cwd, env);
      if (args[0] === 'clone' && layout === 'flat-release') flatten(args.at(-1)!);
      if (command === 'node') {
        observed.push(cwd);
        expect(args.includes('--project')).toBe(layout === 'flat-current' && cwd === first);
        if (args.includes('--project')) expect(args[args.indexOf('--project') + 1]).toBe('example');
      }
      return result;
    };
    updateRuntime('harness-update', context.root, context.config, 'HEAD', run, context.log);
    const release = runtimePointer(context.root, 'current');
    expect(release).not.toBe(first);
    expect(runtimePointer(context.root, 'previous')).toBe(first);
    expect(observed).toEqual(Array.from({ length: 4 }, () => [first, release]).flat());
    expect(existsSync(join(first, 'src/commands.json'))).toBe(layout === 'flat-current');
    expect(existsSync(join(release, 'src/commands/commands.json'))).toBe(layout === 'flat-current');
  } finally { context.temp.remove(); }
});

function runtimeScenario(actualFs: typeof fs) {
  const scenarioState = {} as { board: boolean; fail: string; baseline: Omit<typeof passed, 'decisions'> & { decisions: { scope: string; purpose: string; decision: { verdict: string } | null }[] }; candidate: unknown };

  const temp = temporaryDirectory('runtime-');

  const root = join(temp.path, 'runtime');

  const config = join(temp.path, 'config.yaml');

  const source = `version: 1\nid: example\nroot: .\ncontext: {}\nprofiles:\n  default: {provider: claude, model: claude-opus-5-5, effort: medium}\nroles:\n  coordinator: {profile: default, permissions: []}\ntopology: {actors: {coordinator: {placement: standalone}}, entrypoint: coordinator}\n`;

  const manifest = '\nharnessSmoke:\n  - {project: example, config: config.yaml, issue: 133, pr: 1}\n';

  const log = vi.fn();

  const calls: string[][] = [];
  scenarioState.board = false;
  scenarioState.fail = '';

  const passed = { owner: 'implementer', decisions: [{ scope: 'REVIEW', purpose: 'review', decision: { verdict: 'passed' } }],
    rows: [{ id: 'RESULT', verdict: 'passed' }, { id: 'CI', verdict: 'passed' }] };
  scenarioState.baseline = passed;
  scenarioState.candidate = null;

  const run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    calls.push([command, ...args]);
    if (args.includes(scenarioState.fail)) throw new Error('controlled failure');
    if (command === 'npm' && args.includes('conformance')) {
      expect(env.I247_CONFORMANCE_BINARY).toBe(join(cwd, 'tests/fixtures/conformance/i247-built'));
    }
    if (args[0] === 'rev-parse') return 'a'.repeat(40);
    if (args[0] === 'clone') {
      mkdirSync(join(cwd === process.cwd() ? args.at(-1)! : cwd, 'src/commands'), { recursive: true });
      writeFileSync(join(args.at(-1)!, 'src/commands/commands.json'), JSON.stringify(['briefing', 'task-status', 'pr-status', 'capacity', ...(scenarioState.board ? ['board'] : [])].map(name => ({ name }))));
    }
    if (command === 'node') {
      expect(args[0]).toBe('dist/main.js');
      expect(env.XDG_CACHE_HOME).toMatch(/release-.*\/\.smoke$/);
      expect(args).toContain('--format');
      expect(args).toContain('json');
      const active = existsSync(join(root, 'current')) && cwd === runtimePointer(root, 'current');
      return JSON.stringify(active ? scenarioState.baseline : scenarioState.candidate);
    }
    return '';
  };
  return { actualFs, temp, root, config, source, manifest, log, calls, passed, scenarioState, run };
}
type RuntimeScenario = ReturnType<typeof runtimeScenario>;

function installRuntimeScenario(context: RuntimeScenario) {
  const { root, config, source, manifest, run, log, actualFs, calls, scenarioState } = context;

  expect(() => updateRuntime('bad', root, config, 'HEAD', run, log)).toThrow('Unknown runtime');

  expect(() => updateRuntime('harness-rollback', root, config, '', run, log)).toThrow('No previous');

  writeFileSync(config, source);

  expect(() => updateRuntime('harness-install', root, config, 'HEAD', run, log)).toThrow('Configure harnessSmoke');

  writeFileSync(config, source + manifest);

  vi.stubEnv('I247_CONFORMANCE_BINARY', '/untrusted/alternate');
  scenarioState.fail = 'conformance';
  expect(() => updateRuntime('harness-install', root, config, 'HEAD', run, log)).toThrow('controlled failure');
  expect(existsSync(join(root, 'current'))).toBe(false);
  scenarioState.fail = '';

  assertBudget('runtime install wrapper delegates smoke CLI', () => updateRuntime('harness-install', root, config, 'HEAD', run, log));

  const first = runtimePointer(root, 'current');
  expect(calls).toContainEqual(['npm', 'run', 'conformance']);

  expect(JSON.parse(actualFs.readFileSync(join(first, '.verified-runtime.json'), 'utf8'))).toEqual({ sha: 'a'.repeat(40) });

  expect(log).toHaveBeenCalledWith('board: not provided by this revision');
  return first;
}

function checkRuntimeRegressions(context: RuntimeScenario, first: string) {
  const { root, config, run, log, passed, scenarioState, actualFs } = context;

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
    scenarioState.candidate = changed;
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow(/Smoke regression: example issue #133 (task-status|pr-status)\./);
    expect(runtimePointer(root, 'current')).toBe(first);
    expect(existsSync(join(root, 'previous'))).toBe(false);
    expect(actualFs.readdirSync(root)).toEqual(['bin', 'current', first.split('/').at(-1)]);
  }

  for (const malformed of [null, { owner: 'ok', decisions: 'invalid' }]) {
    scenarioState.candidate = malformed;
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow();
    expect(runtimePointer(root, 'current')).toBe(first);
  }
}

function checkRuntimeTransitions(context: RuntimeScenario, first: string) {
  const { root, config, run, log, passed, scenarioState, calls } = context;

  mkdirSync(join(first, 'dist/commands'), { recursive: true });
  fs.renameSync(join(first, 'src/commands/commands.json'), join(first, 'dist/commands/commands.json'));
  scenarioState.candidate = passed;

  scenarioState.baseline = { owner: 'Unassigned', decisions: [{ ...passed.decisions[0], decision: { verdict: 'unknown' } }], rows: [{ id: 'RESULT', verdict: 'failed' }] };

  assertBudget('runtime update wrapper delegates smoke CLI', () => updateRuntime('harness-update', root, config, 'HEAD', run, log));

  assertBudget('runtime rollback wrapper restores previous release', () => updateRuntime('harness-rollback', root, config, '', run, log));

  scenarioState.baseline = { ...scenarioState.baseline, owner: '❔ unknown', decisions: [{ ...passed.decisions[0], decision: null }] };

  updateRuntime('harness-update', root, config, 'HEAD', run, log);

  updateRuntime('harness-rollback', root, config, '', run, log);

  scenarioState.baseline = passed;

  scenarioState.candidate = { ...passed, reason: 'new wording', next: 'new guidance', rows: passed.rows.map(row => ({ ...row, status: 'different wording' })) };

  for (const failure of ['conformance', 'task-status']) {
    scenarioState.fail = failure;
    expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('controlled failure');
    expect(runtimePointer(root, 'current')).toBe(first);
  }

  scenarioState.fail = '';

  scenarioState.board = true;

  updateRuntime('harness-update', root, config, 'HEAD', run, log);

  expect(calls.some(call => call.includes('board'))).toBe(true);

  const second = runtimePointer(root, 'current');

  expect(second).not.toBe(first);

  updateRuntime('harness-rollback', root, config, '', run, log);

  expectReleasePointers(root, first, second);

  rmSync(join(root, 'current'));

  vi.spyOn(process.stdout, 'write').mockReturnValue(true);

  updateRuntime('harness-rollback', root, config, '', run);

  expect(process.stdout.write).toHaveBeenCalledWith(expect.stringContaining('Runtime restored'));

  rmSync(join(root, 'current'));

  symlinkSync(first, join(root, 'current'));
}

function checkRuntimeConfiguration(context: RuntimeScenario) {
  const { root, config, source, manifest, run, log } = context;

  const invalidSha = () => 'invalid';

  expect(() => updateRuntime('harness-update', root, config, 'HEAD', invalidSha, log)).toThrow('full commit SHA');

  writeFileSync(config, source + manifest.replace('project: example', 'project: absent'));

  expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('configured project');

  writeFileSync(config, source + manifest + '\ncapacitySource: {command: [no], cwd: ., cacheFile: cache}\n');

  expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('built-in');

  writeFileSync(config, source + manifest);

  const missing = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => {
    const output = run(command, args, cwd, env);
    if (args[0] === 'clone') writeFileSync(join(args.at(-1)!, 'src/commands/commands.json'), '[]');
    return output;
  };

  expect(() => updateRuntime('harness-update', root, config, 'HEAD', missing, log)).toThrow('Smoke command unavailable');
}

function checkRuntimeActivation(context: RuntimeScenario) {
  const { root, config, run, log, actualFs } = context;

  const before = runtimePointer(root, 'current');

  const oldPrevious = runtimePointer(root, 'previous');

  const rename = actualFs.renameSync;

  const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (to === join(root, 'current')) throw new Error('activation unavailable');
    return rename(from, to);
  });

  expect(() => updateRuntime('harness-update', root, config, 'HEAD', run, log)).toThrow('activation unavailable');

  expectReleasePointers(root, before, oldPrevious);

  renameSpy.mockRestore();

  for (const failure of ['previous', 'journal', 'report', 'lock']) {
    const prior = runtimePointer(root, 'current');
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
    const committed = runtimePointer(root, 'current');
    expect({ failure, committed }).not.toEqual({ failure, committed: prior });
    expect(existsSync(committed)).toBe(true);
    renameFault.mockRestore();
    removeFault.mockRestore();
    if (failure === 'lock') rmSync(join(root, '.update-lock'), { recursive: true });
    // A fresh invocation recovers persisted state, then rollback uses the right release.
    updateRuntime('harness-rollback', root, config, '', run, log);
    expectReleasePointers(root, prior, committed);
    expect(existsSync(committed)).toBe(true);
  }
}

function checkRuntimePointers(context: RuntimeScenario, first: string) {
  const { root, config, run, log } = context;

  let preserved = '';

  const moved = (line: string) => {
    if (!line.startsWith('Runtime verified:')) return;
    preserved = runtimePointer(root, 'current');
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
}

function expectReleasePointers(root: string, current: string, previous: string) {
  expect(runtimePointer(root, 'current')).toBe(current);
  expect(runtimePointer(root, 'previous')).toBe(previous);
}

function runtimePointer(root: string, name: string) {
  return readlinkSync(join(root, name));
}

it('infers custom runtime roots from wrapper and direct release launchers', () => {
  const temp = temporaryDirectory('runtime-root-');
  try {
    vi.stubEnv('HARNESS_RUNTIME', '');
    vi.stubEnv('I247_INVOKED_LAUNCHER', join(temp.path, 'bin/i247'));
    mkdirSync(join(temp.path, 'current'));
    expect(runtimeRoot()).toBe(temp.path);
    rmSync(join(temp.path, 'current'), { recursive: true });
    const release = join(temp.path, 'release-one');
    mkdirSync(release);
    writeFileSync(join(release, '.verified-runtime.json'), '{}');
    vi.stubEnv('I247_INVOKED_LAUNCHER', join(release, 'bin/i247'));
    expect(runtimeRoot()).toBe(temp.path);
    vi.stubEnv('HARNESS_RUNTIME', '/explicit');
    expect(runtimeRoot()).toBe('/explicit');
    vi.stubEnv('HARNESS_RUNTIME', '');
    vi.stubEnv('I247_INVOKED_LAUNCHER', join(temp.path, 'checkout/bin/i247'));
    expect(runtimeRoot()).not.toBe(temp.path);
  } finally { temp.remove(); }
});

const commandDefinitions = z.array(z.looseObject({ name: z.string() }));
