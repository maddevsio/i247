import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { runDemo } from '../src/demo.js';
import { Factory } from '../src/domain/engine.js';
import type { Task } from '../src/domain/types.js';
import { createMcpServer } from '../src/mcp.js';
import { startMcp } from '../src/stdio.js';
import { Store } from '../src/storage.js';
import { callTool, createTools, type FactoryTool } from '../src/tools.js';
import { actors, configuration } from './fixture.js';

const stdio = vi.hoisted(() => ({ serve: vi.fn() }));
vi.mock('@modelcontextprotocol/server/stdio', () => ({ serveStdio: stdio.serve }));

describe('role-bound production interfaces', () => {
  let directory: string;
  let config: ReturnType<typeof configuration>;
  let store: Store;
  let factory: Factory;
  let tools: FactoryTool[];
  let task: Task;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'factory-interface-'));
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
    rmSync(directory, { recursive: true });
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
    for (const extra of [{ kind: 'review' }, { capability: 'acceptance.record' }, { role: 'reviewer' }]) {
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
