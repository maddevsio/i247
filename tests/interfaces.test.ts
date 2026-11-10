import { execFileSync } from 'node:child_process';
import * as childProcess from 'node:child_process';
import { stringify } from 'yaml';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { runDemo } from '../src/demo.js';
import { Factory } from '../src/domain/engine.js';
import type { Task, VerificationAttempt } from '../src/domain/types.js';
import { createMcpServer } from '../src/mcp.js';
import { startMcp } from '../src/stdio.js';
import { Store } from '../src/storage.js';
import { callTool, createTools, type FactoryTool } from '../src/tools.js';
import { actors, configuration, verificationWorkspace } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';

const stdio = vi.hoisted(() => ({ serve: vi.fn() }));
vi.mock('@modelcontextprotocol/server/stdio', () => ({ serveStdio: stdio.serve }));

describe('role-bound production interfaces', () => {
  let directory: string;
  let removeDirectory: () => void;
  let config: ReturnType<typeof configuration>;
  let store: Store;
  let factory: Factory;
  let tools: FactoryTool[];
  let task: Task;
  beforeEach(() => {
    const temp = temporaryDirectory('factory-interface-');
    directory = temp.path;
    removeDirectory = temp.remove;
    config = configuration();
    config.projects.sample.root = directory;
    config.projects.sample.context = { product: 'context.txt' };
    writeFileSync(join(directory, 'context.txt'), 'abcdefghij');
    store = new Store(join(directory, 'state.sqlite'));
    factory = new Factory(config, store);
    tools = createTools(config, actors.coordinator, factory);
    task = callTool(tools, 'task.create', { requestId: 'interface', projectId: 'sample', processId: 'feature', title: 'Exercise interfaces' }) as Task;
  });
  afterEach(() => {
    store.close();
    removeDirectory();
    vi.restoreAllMocks();
    stdio.serve.mockReset();
  });

  it('runs the sample lifecycle through production tools', () => {
    const result = runDemo(config) as { task: Task };
    expect(result.task.stage).toBe('done');
    expect(result.task.evidence.map((item) => item.kind)).toEqual(['work', 'check', 'review', 'acceptance']);
  });

  it('denies identity spoofing, unavailable tools and malformed tool inputs', () => {
    const worker = createTools(config, actors.implementer, factory);
    expect(worker.map((tool) => tool.name)).not.toContain('task.create');
    expect(() => callTool(worker, 'task.create', {})).toThrow('unavailable');
    expect(() => callTool(worker, 'assignment.claim', { taskId: task.id, role: 'coordinator' })).toThrow();
    expect(() => createTools(config, { role: 'missing', sessionId: 'x' }, factory)).toThrow('Unknown role');
    expect(() => createTools(config, { role: 'reviewer', sessionId: ' ' }, factory)).toThrow('empty session');
    expect(() => callTool(worker, 'context.get', { taskId: task.id, topic: 'product', offset: 0, limit: 9000 })).toThrow();
  });

  it('binds evidence kinds on the server and rejects foreign kind or capability inputs', () => {
    const worker = createTools(config, actors.implementer, factory);
    callTool(worker, 'assignment.claim', { taskId: task.id });
    callTool(worker, 'work.submit', { taskId: task.id, revision: 'candidate', summary: 'Implemented' });
    const check = { taskId: task.id, revision: 'candidate', passed: true, command: 'make check' };
    for (const extra of [{ kind: 'review' }, { capability: 'acceptance.record' }, { role: 'reviewer' }, { source: 'runner' }, { verificationAttemptId: 'forged' }]) {
      expect(() => callTool(worker, 'check.record', { ...check, ...extra })).toThrow();
    }
    expect(() => callTool(worker, 'review.record', { ...check, approved: true, summary: 'Forged' })).toThrow('unavailable');
    const result = callTool(worker, 'check.record', check) as Task;
    expect(result.evidence.map(item => item.kind)).toEqual(['work', 'check']);
    expect(result.evidence.at(-1)).toMatchObject({ revision: 'candidate', sessionId: actors.implementer.sessionId });
  });

  it('persists launch bindings, human stops and explicit capacity uncertainty', () => {
    const intent = callTool(tools, 'launch.request', { taskId: task.id, requestId: 'launch-example' }) as { id: string };
    const bound = callTool(tools, 'launch.bind', { intentId: intent.id, threadId: 'actual-thread', link: 't3-thread://v2/environment/thread' }) as { status: string };
    expect(bound.status).toBe('bound');
    expect(callTool(tools, 'capacity.snapshot', {})).toMatchObject({ source: 'unconnected', profiles: [{ id: 'coordinator', model: 'gpt-6.1-terra', quota: 'unknown' }, { id: 'default', model: 'configured-in-t3', quota: 'unknown' }] });
    callTool(tools, 'task.stop', { taskId: task.id, reason: 'Human stopped this experiment' });
    expect(callTool(tools, 'task.resume', { taskId: task.id })).toMatchObject({ stopped: false });
  });

  it('dispatches independent legacy work, yields by closing the process, and resumes on evidence without duplicate transitions', () => {
    // Real capability/store behavior; not a claim of live T3 alarm delivery or pilot acceptance.
    config.roles.router = config.roles.coordinator;
    delete config.roles.coordinator;
    config.topology.coordinator = 'router';
    const router = { role: 'router', sessionId: 'same-coordinator' };
    tools = createTools(config, router, factory);
    const independent = callTool(tools, 'task.create', { requestId: 'independent', projectId: 'sample', processId: 'feature', title: 'Independent worker continues' }) as Task;
    const request = { taskId: task.id, requestId: 'bounded-dispatch' };
    const launched = callTool(tools, 'launch.request', request);
    const beforeYield = factory.overview(router);
    for (const forbidden of ['work.submit', 'review.record', 'acceptance.record', 'context.get']) {
      expect(() => callTool(tools, forbidden, { taskId: task.id })).toThrow('unavailable');
    }
    store.close(); // Yield does not wait for all workers; no schedule is enabled or reset.
    store = new Store(join(directory, 'state.sqlite'));
    factory = new Factory(config, store);
    tools = createTools(config, router, factory);
    expect(callTool(tools, 'launch.request', request)).toEqual(launched);
    expect(factory.overview(router)).toEqual(beforeYield);
    const worker = createTools(config, actors.implementer, factory);
    callTool(worker, 'assignment.claim', { taskId: task.id });
    callTool(worker, 'work.submit', { taskId: task.id, revision: 'event-candidate', summary: 'Worker reply' });
    const reported = callTool(worker, 'check.record', { taskId: task.id, revision: 'event-candidate', passed: true, command: 'fixture gate, not pilot proof' }) as Task;
    const transition = { taskId: task.id, expectedVersion: reported.version, transition: 'submit' };
    expect(callTool(tools, 'task.advance', transition)).toMatchObject({ stage: 'review' });
    const afterResume = factory.overview(router);
    expect(afterResume.tasks.find(t => t.id === independent.id)).toMatchObject({ stage: 'implementation', stopped: false });
    expect(() => callTool(tools, 'task.advance', transition)).toThrow('Stale task version');
    expect(() => callTool(tools, 'launch.request', request)).toThrow('earlier stage activation');
    expect(factory.overview(router)).toEqual(afterResume);
  });

  function contextTools(): FactoryTool[] {
    const worker = createTools(config, actors.implementer, factory);
    callTool(worker, 'assignment.claim', { taskId: task.id });
    return worker;
  }

  function context(worker: FactoryTool[], offset: number, limit: number) {
    return callTool(worker, 'context.get', { taskId: task.id, topic: 'product', offset, limit });
  }

  it('returns bounded bytes and stable full-content versions', () => {
    const worker = contextTools();
    const version = createHash('sha256').update('abcdefghij').digest('hex');
    expect(context(worker, 2, 3)).toMatchObject({ content: 'cde', nextOffset: 5, version });
    expect(context(worker, 0, 10)).toMatchObject({ content: 'abcdefghij', nextOffset: null });
    expect(context(worker, 20, 3)).toMatchObject({ content: '', nextOffset: null });
    writeFileSync(join(directory, 'context.txt'), 'x'.repeat(17000));
    expect(context(worker, 8500, 2)).toMatchObject({ content: 'xx', totalBytes: 17000 });
  });

  it('rejects absent topics, lexical escapes and symlink escapes', () => {
    const worker = contextTools();
    const payload = { taskId: task.id, offset: 0, limit: 2 };
    expect(() => callTool(worker, 'context.get', { ...payload, topic: 'missing' })).toThrow('Unknown context');
    config.projects.sample.context.product = '../outside';
    expect(() => context(worker, 0, 1)).toThrow('escapes');
    symlinkSync(process.execPath, join(directory, 'outside-link'));
    config.projects.sample.context.product = 'outside-link';
    expect(() => context(worker, 0, 1)).toThrow('escapes');
  });

  it('closes context handles when a filesystem read fails', () => {
    const worker = contextTools();
    config.projects.sample.context.product = '.';
    expect(() => context(worker, 0, 1)).toThrow();
  });

  it('serves real MCP discovery, validated calls and domain errors', async () => {
    const server = createMcpServer(tools);
    const client = new Client({ name: 'factory-test', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('launch.request');
      const result = await client.callTool({ name: 'production.overview', arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(await client.callTool({ name: 'launch.request', arguments: { taskId: 'absent', requestId: 'bad' } })).toMatchObject({ isError: true });
      expect(await client.callTool({ name: 'task.create', arguments: { role: 'spoof' } })).toMatchObject({ isError: true });
      await expect(client.callTool({ name: 'review.record', arguments: {} })).rejects.toThrow();
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('wires stdio lifecycle cleanup to the underlying MCP session', () => {
    const close = vi.fn();
    stdio.serve.mockImplementation((build: () => ReturnType<typeof createMcpServer>) => {
      build().server.onclose!();
    });
    startMcp(tools, close);
    expect(close).toHaveBeenCalledOnce();
  });

  function cliArgs(): string[] {
    return ['--config', 'examples/factory.yaml', '--db', join(directory, 'nested', 'cli.sqlite'), '--role', 'coordinator', '--session', 'operator'];
  }

  it('runs CLI tools and calls, validates errors and frees databases', () => {
    const output: string[] = [];
    const write = (value: string) => { output.push(value); };
    runCli([...cliArgs(), 'tools'], write);
    expect(JSON.parse(output.pop()!)).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'task.create' })]));
    runCli([...cliArgs(), 'call', 'production.overview', '{}'], write);
    expect(JSON.parse(output.pop()!)).toMatchObject({ tasks: [] });
    runCli(['--config', 'examples/factory.yaml', 'demo'], write);
    expect(JSON.parse(output.pop()!)).toMatchObject({ task: { stage: 'done' } });
    expect(() => runCli([], write)).toThrow('Required');
    expect(() => runCli(['demo'], write)).toThrow('requires --config');
    expect(() => runCli([...cliArgs(), 'unknown'], write)).toThrow('Expected');
    expect(() => runCli([...cliArgs(), 'call'], write)).toThrow('requires a tool');
    expect(() => runCli([...cliArgs(), 'call', 'x'], write)).toThrow('requires a tool');
    expect(() => runCli([...cliArgs(), 'call', 'production.overview', '{'], write)).toThrow();
    const roleIndex = cliArgs().indexOf('--role') + 1;
    const invalidRole = cliArgs();
    invalidRole[roleIndex] = 'unknown';
    expect(() => runCli([...invalidRole, 'tools'], write)).toThrow('Unknown role');
    expect(() => runCli([...cliArgs(), 'call', 'work.submit', '{}'], write)).toThrow('unavailable');
  });

  it('runs the actual entry module and serve command without writing nonprotocol stdout', async () => {
    const previous = process.argv;
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    process.argv = ['node', 'main.js', ...cliArgs(), 'tools'];
    try {
      await import('../src/main.js');
      expect(output).toHaveBeenCalled();
    } finally {
      process.argv = previous;
      output.mockRestore();
    }
    stdio.serve.mockImplementation((build: () => ReturnType<typeof createMcpServer>) => { build().server.onclose!(); });
    const write = vi.fn();
    runCli([...cliArgs(), 'serve'], write);
    expect(write).not.toHaveBeenCalled();
  });

  it('cleans demonstration state when a configured role cannot execute its assignment', () => {
    config.roles.implementer.tools = [];
    expect(() => runDemo(config)).toThrow('unavailable');
    expect(readFileSync(join(directory, 'context.txt'), 'utf8')).toBe('abcdefghij');
  });
});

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
    ({ directory, root, db } = verificationWorkspace());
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
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.mocked(childProcess.spawnSync).mockReset(); store.close(); rmSync(directory, { recursive: true }); });

  it('persists intent before execution, records automatic exact-revision evidence, and rejects a later failure', () => {
    const script = `import { DatabaseSync } from 'node:sqlite';\nconst db = new DatabaseSync(${JSON.stringify(db)});\nconst rows = db.prepare("SELECT value FROM records WHERE kind = 'verification'").all();\nif (!rows.some(row => JSON.parse(row.value).status === 'running')) process.exit(2);\nconsole.log('durable-running-attempt');\ndb.close();\n`;
    writeFileSync(join(root, 'inspect.mjs'), script);
    recipe('inspect', `${process.execPath} inspect.mjs`);
    const passed = run();
    expect(passed).toMatchObject({ status: 'completed', evidenceRecorded: true, result: { passed: true, before: revision, after: revision, exitCode: 0, command: ['make', '--no-print-directory', 'inspect'] } });
    expect(passed.result!.stdout).toContain('durable-running-attempt');
    expect(current().evidence.at(-1)).toMatchObject({ kind: 'check', revision, workCycle: 1, passed: true, source: 'runner', verificationAttemptId: passed.id });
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

  it('isolates target Make commands from factory selectors and recursive Make control variables', () => {
    for (const key of ['CONFIG', 'DB', 'ROLE', 'SESSION', 'TASK', 'REVISION', 'CHECK', 'CHECKOUT', 'PROJECT']) vi.stubEnv(key, 'foreign-factory-selector');
    vi.stubEnv('MAKEFLAGS', ' -- ROLE=intruder TASK=foreign');
    vi.stubEnv('MAKEOVERRIDES', 'ROLE=intruder');
    vi.stubEnv('GNUMAKEFLAGS', '--silent');
    vi.stubEnv('MFLAGS', '-s');
    recipe('environment', 'test -z "$$ROLE$$TASK$$CONFIG$$DB$$SESSION$$REVISION$$CHECK$$CHECKOUT$$PROJECT"');
    expect(run().result).toMatchObject({ passed: true, exitCode: 0 });
  });

  it.each(['MAKEFILES', 'MAKE', 'MAKE_COMMAND'])('does not let inherited %s mask a failing configured check', control => {
    recipe('quality', control === 'MAKEFILES' ? '@exit 7' : '@$(MAKE) child\nchild:\n\t@exit 7');
    const baseline = run();
    expect(baseline.result).toMatchObject({ passed: false, exitCode: 2 });
    const injected = join(directory, 'injected.mk');
    writeFileSync(injected, 'SHELL := /bin/true\n');
    vi.stubEnv(control, control === 'MAKEFILES' ? injected : '/bin/true');
    const polluted = run();
    expect(polluted.result).toMatchObject({ passed: false, exitCode: 2, before: revision, after: revision });
    expect(git('status', '--porcelain')).toBe('');
    expect(git('rev-parse', 'HEAD')).toBe(revision);
    expect(factory.readiness(current(), 'submit')).toEqual(['check']);
    expect(current().evidence.filter(item => item.kind === 'check').map(item => item.passed)).toEqual([false, false]);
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
    config.roles.reviewer.tools.push('check.run');
    expect(() => factory.finishVerification({ role: 'reviewer', sessionId: implementer.sessionId }, pending.id, first.result!)).toThrow('ownership');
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
