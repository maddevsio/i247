import { execFileSync } from 'node:child_process';
import * as childProcess from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { Factory } from '../src/domain/engine.js';
import type { VerificationAttempt } from '../src/domain/types.js';
import { Store } from '../src/storage.js';
import { callTool, createTools } from '../src/tools.js';
import { actors, configuration } from './fixture.js';

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof childProcess>();
  return { ...actual, spawnSync: vi.fn(actual.spawnSync) };
});

// Actual disposable Git checkouts and Make recipes exercise execution rather than declared fixture passes.
describe('allowlisted Make verification', () => {
  let directory: string;
  let root: string;
  let db: string;
  let store: Store;
  let factory: Factory;
  let config: ReturnType<typeof configuration>;
  let taskId: string;
  let revision: string;
  const { implementer, coordinator } = actors;
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const input = (check = 'quality') => ({ taskId, revision, checkout: root, check });
  const run = (check = 'quality') => callTool(createTools(config, implementer, factory), 'check.run', input(check)) as VerificationAttempt;
  const current = () => factory.overview(coordinator).tasks[0];
  const advance = () => factory.advanceTask(coordinator, { taskId, expectedVersion: current().version, transition: 'submit' });
  const submit = () => factory.submitWork(implementer, { taskId, revision, summary: 'Disposable verification fixture' });
  const recipe = (target: string, command: string) => {
    writeFileSync(join(root, 'Makefile'), `${target}:\n\t${command}\n`);
    git('add', '.'); git('commit', '-m', target);
    revision = git('rev-parse', 'HEAD');
    submit();
    config.projects.sample.verification!.quality.target = target;
  };
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'factory-verification-'));
    root = join(directory, 'checkout'); mkdirSync(root);
    db = join(directory, 'production.sqlite');
    config = configuration();
    config.projects.sample.root = root;
    config.projects.sample.verification = { quality: { target: 'quality', timeoutMs: 10000 } };
    git('init'); git('config', 'user.name', 'Verification fixture'); git('config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(root, 'Makefile'), 'quality:\n\t@echo actual-fixture-command\n');
    git('add', '.'); git('commit', '-m', 'Fixture checkout');
    revision = git('rev-parse', 'HEAD');
    store = new Store(db); factory = new Factory(config, store);
    taskId = factory.createTask(coordinator, { requestId: 'verification-fixture', projectId: 'sample', processId: 'feature', title: 'Exercise real disposable Make commands' }).id;
    factory.claim(implementer, { taskId }); submit();
  });
  afterEach(() => { vi.restoreAllMocks(); vi.mocked(childProcess.spawnSync).mockReset(); store.close(); rmSync(directory, { recursive: true }); });

  it('persists intent before execution, records automatic exact-revision evidence, and rejects a later failure', () => {
    const script = `import { DatabaseSync } from 'node:sqlite';\nconst db = new DatabaseSync(${JSON.stringify(db)});\nconst rows = db.prepare("SELECT value FROM records WHERE kind = 'verification'").all();\nif (!rows.some(row => JSON.parse(row.value).status === 'running')) process.exit(2);\nconsole.log('durable-running-attempt');\ndb.close();\n`;
    writeFileSync(join(root, 'inspect.mjs'), script);
    recipe('inspect', `${process.execPath} inspect.mjs`);
    const passed = run();
    expect(passed).toMatchObject({ status: 'completed', evidenceRecorded: true, result: { passed: true, before: revision, after: revision, exitCode: 0, command: ['make', '--no-print-directory', 'inspect'] } });
    expect(passed.result!.stdout).toContain('durable-running-attempt');
    expect(current().evidence.at(-1)).toMatchObject({ kind: 'check', revision, workCycle: 1, passed: true });
    expect(JSON.parse(current().evidence.at(-1)!.detail)).toMatchObject({ source: 'runner', attemptId: passed.id });
    store.close(); store = new Store(db); factory = new Factory(config, store);
    expect(store.get('verification', passed.id)).toEqual(passed);
    expect(factory.readiness(current(), 'submit')).toEqual([]);
    config.projects.sample.verification!.quality.target = 'missing';
    const failed = run();
    expect(failed.result).toMatchObject({ passed: false, exitCode: 2 });
    expect(() => advance()).toThrow('Missing passing check');
    expect(() => factory.finishVerification(implementer, passed.id, passed.result!)).toThrow('Active verification');
  });

  it('rejects unknown checks, stale revisions, foreign owners, and missing work before executing', () => {
    expect(() => run('constructor')).toThrow('Unknown configured');
    delete config.projects.sample.verification;
    expect(() => run()).toThrow('Unknown configured');
    expect(() => factory.beginVerification(implementer, { ...input(), revision: 'wrong' })).toThrow('stale');
    expect(() => factory.beginVerification(actors.reviewer, input())).toThrow('Forbidden');
    expect(() => factory.beginVerification({ ...implementer, sessionId: 'foreign' }, input())).toThrow('ownership');
    expect(store.list('verification')).toEqual([]);
  });

  it('requires new-cycle work and strict runner-selected inputs', () => {
    const tools = createTools(config, implementer, factory);
    expect(() => callTool(tools, 'check.run', { ...input(), command: 'arbitrary' })).toThrow();
    run(); advance();
    factory.advanceTask(coordinator, { taskId, expectedVersion: current().version, transition: 'rework' });
    factory.claim(implementer, { taskId });
    expect(() => run()).toThrow('requires submitted work');
    submit();
    expect(run().result!.passed).toBe(true);
  });

  it('records checkout and pre-execution revision/dirty-tree rejections without running Make', () => {
    const tools = createTools(config, implementer, factory);
    const wrong = callTool(tools, 'check.run', { ...input(), checkout: directory }) as VerificationAttempt;
    expect(wrong.result!.error).toContain('Expected checkout');
    git('commit', '--allow-empty', '-m', 'Unexpected head');
    expect(run().result!.error).toContain('before execution');
    git('reset', '--hard', revision);
    writeFileSync(join(root, 'untracked'), 'dirty');
    const dirty = run();
    expect(dirty.result).toMatchObject({ passed: false, exitCode: null, after: null });
    expect(dirty.result!.error).toContain('clean checkout');
    expect(readFileSync(join(root, 'untracked'), 'utf8')).toBe('dirty');
    expect(() => advance()).toThrow('Missing passing check');
  });

  it.each([
    ['dirty', `${process.execPath} -e "require('fs').writeFileSync('unexpected', 'changed')"`],
    ['head', 'git -c user.name=fixture -c user.email=fixture@example.invalid commit --allow-empty -m changed'],
    ['gitfailure', 'mv .git .git-saved'],
  ])('rejects %s checkout changes after a successful command', (target, command) => {
    recipe(target, command);
    const result = run().result!;
    expect(result.passed).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(result.error).toMatch(/changed during|Unable to inspect/);
    expect(() => advance()).toThrow('Missing passing check');
  });

  it('bounds command runtime and output and keeps failures nonpassing', () => {
    recipe('timeout', `${process.execPath} -e "setTimeout(() => {}, 20000)"`);
    config.projects.sample.verification!.quality.timeoutMs = 100;
    expect(run().result).toMatchObject({ passed: false, signal: 'SIGKILL', exitCode: null });
    recipe('output', `${process.execPath} -e "process.stdout.write('x'.repeat(1000000)); process.stderr.write('y'.repeat(1000000))"`);
    config.projects.sample.verification!.quality.timeoutMs = 10000;
    const result = run().result!;
    expect(result.passed).toBe(false);
    expect(result.error).toBeTruthy();
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(8192);
    expect(Buffer.byteLength(result.stderr)).toBeLessThanOrEqual(8192);
  });

  it('records filesystem/git and OS execution errors without inventing passing results', () => {
    const tools = createTools(config, implementer, factory);
    expect((callTool(tools, 'check.run', { ...input(), checkout: join(directory, 'absent') }) as VerificationAttempt).result!.passed).toBe(false);
    const original = vi.mocked(childProcess.spawnSync).getMockImplementation()!;
    vi.mocked(childProcess.spawnSync).mockImplementation(((command: string, ...args: unknown[]) => {
      if (command === 'make') return { status: null, signal: null, stdout: null, stderr: null, error: new Error('spawn unavailable') };
      return Reflect.apply(original, childProcess, [command, ...args]);
    }) as typeof childProcess.spawnSync);
    expect(run().result).toMatchObject({ passed: false, stdout: '', stderr: '', error: 'spawn unavailable' });
  });

  it('cannot attach completed results after ownership, revision, cycle or stop changes', () => {
    const first = run();
    const pending = factory.beginVerification(implementer, input()).attempt;
    expect(() => factory.finishVerification({ ...implementer, sessionId: 'foreign' }, pending.id, first.result!)).toThrow('ownership');
    factory.stopTask(coordinator, { taskId, reason: 'User intervention during command' });
    const stale = factory.finishVerification(implementer, pending.id, first.result!);
    expect(stale).toMatchObject({ evidenceRecorded: false, result: { passed: false, error: expect.stringContaining('changed during') } });
    factory.resumeTask(coordinator, { taskId }); factory.claim(implementer, { taskId });
    const revisionPending = factory.beginVerification(implementer, input()).attempt;
    factory.submitWork(implementer, { taskId, revision: 'new-revision', summary: 'Concurrent implementation' });
    expect(factory.finishVerification(implementer, revisionPending.id, first.result!).evidenceRecorded).toBe(false);
    expect(() => factory.finishVerification(implementer, 'absent', first.result!)).toThrow('ownership');
    expect(current().evidence.filter(item => item.kind === 'check')).toHaveLength(1);
  });

  it('runs the Make-facing CLI with JSON stdout and a failing exit on a recorded failure', () => {
    const configPath = join(directory, 'factory.yaml');
    writeFileSync(configPath, stringify(config));
    const args = ['--config', configPath, '--db', db, '--role', implementer.role, '--session', implementer.sessionId,
      '--task', taskId, '--revision', revision, '--check', 'quality', '--checkout', root, 'verify'];
    const output: string[] = [];
    runCli(args, value => { output.push(value); });
    expect(JSON.parse(output.pop()!).result.passed).toBe(true);
    writeFileSync(join(root, 'dirty'), 'change');
    expect(() => runCli(args, value => { output.push(value); })).toThrow('Verification failed');
    expect(JSON.parse(output.pop()!).result.passed).toBe(false);
    expect(() => runCli(args.filter(value => value !== '--task' && value !== taskId), () => {})).toThrow('verify requires');
  });
});
