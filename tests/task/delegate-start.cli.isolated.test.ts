import * as orca from '../../src/ade/orca-placement.js';
import type { Session } from '../../src/model/session.js';
import type { BindingPlacement } from '../../src/config/state/schema.js';
import { args, data, fixtureFile, verbState } from '../fixtures/task-verb-fixture.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { sessionBindingKey } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import type { FactoryConfig } from '../../src/config/config.js';
import * as host from '../../src/runtime/t3-thread.js';
import { checkpointState } from '../fixtures/github-fixture.js';
import { runTaskVerb } from '../../src/task/verbs.js';
import { runSynchronousCli } from '../fixtures/input/synchronous-cli.js';

const role = 'implementer', child = 'builder', parentRole = 'coordinator', parent = 'controlled-parent', task = '8';
const key = sessionBindingKey(role, child, task);
const project = ['--config', fixtureFile.path];
const owner = ['--role', parentRole, '--session', parent];
const assign = ['task-assign', ...project, ...owner, '--issue', task, '--target-role', role, '--target-session', child];
const status = ['task-status', ...project, '--issue', task];
const start = ['task-start', ...args, '--checkout', '/worker/worktree'];
const placement = { kind: 'delegate', role, parentRole, parentThreadId: parent, task } as const;

const startProjectionSchema = z.looseObject({
  state: z.string(), phase: z.string(), reason: z.string(), next: z.string(), nextCommand: z.string().nullable(),
});
const requestReceiptSchema = z.object({ requestId: z.string() });
const assignmentReceiptSchema = requestReceiptSchema.extend({ start: startProjectionSchema });

function invoke(command: string[], format: 'text'): string;
function invoke(command: string[]): unknown;
function invoke(command: string[], format = 'json'): unknown {
  let output = '';
  runSynchronousCli([...command, '--format', format], value => { output += value; });
  return format === 'json' ? JSON.parse(output) : output;
}

function prepare(configure?: (config: FactoryConfig) => void) {
  const config = JSON.parse(readFileSync(fixtureFile.path, 'utf8')) as FactoryConfig;
  config.scheduling = { command: ['fixture-t3'], threads: {}, alias: 'fixture', schedules: {} };
  configure?.(config);
  writeFileSync(fixtureFile.path, JSON.stringify(config));
  const store = coreStore(readTrackedConfig(fixtureFile.path));
  store.update((state, save) => {
    delete state!.bindings[key];
    delete state!.issueFacts?.[verbState.f.issues.get(8)!.html_url];
    save(state!);
  });
  verbState.f.issues.get(8)!.body = data.header('—');
  return store;
}

function hostThread(thread: object | Error) {
  vi.spyOn(host, 'readT3Thread').mockImplementation((command, session, messages) => {
    expect([command, session, messages]).toEqual([['fixture-t3'], child, 0]);
    if (thread instanceof Error) throw thread;
    return { thread };
  });
}

function bind(observed: BindingPlacement & { session?: Session }, receiptKey = key) {
  return invoke(['state', 'bind', ...project, ...owner, '--key', receiptKey, '--value', child, '--text', 'Controlled T3 host receipt', '--placement', JSON.stringify(observed)]);
}

it('preserves a blocked assignment through verified binding and a single worker start in the same cycle', () => {
  const store = prepare();
  hostThread({ threadId: child, parentThreadId: parent, relationshipToParent: 'subagent' });
  const assigned = assignmentReceiptSchema.parse(invoke(assign));
  const command = assigned.start.nextCommand;
  if (command === null) throw new Error('Expected a delegate placement command');
  expect(assigned.start).toMatchObject({ state: 'blocked', reason: expect.stringContaining('Missing current delegate placement receipt') as unknown });
  expect(invoke(status)).toMatchObject({ state: 'blocked', nextCommand: command, execution: null });
  expect(invoke(assign, 'text')).toContain(`placement command: ${command}\n`);
  expect(invoke(status, 'text')).toContain(`placement command: ${command}\n`);
  expect(store.read()!.bindings[key]).toBeUndefined();
  expect(() => invoke(start)).toThrow('Missing current delegate placement receipt');
  expect(() => bind({ ...placement, parentThreadId: 'wrong-parent' })).toThrow('unobserved');
  expect(() => bind({ ...placement, task: '9' })).toThrow('Placement binding key');
  bind({ ...placement, task: '9' }, sessionBindingKey(role, child, '9'));
  expect(() => invoke(start)).toThrow('another role or task');
  const flags = command.match(/'[^']*'|[^\s]+/g)!.slice(1).map(value => value.replace(/^'|'$/g, ''));
  expect(invoke(flags)).toMatchObject({ registered: { threadId: child, placement } });
  expect(invoke(status)).toMatchObject({ state: 'ready', execution: null, next: expect.stringContaining('runs task-start') as unknown });
  expect(invoke(assign)).toMatchObject({ requestId: assigned.requestId, start: { state: 'ready' } });
  const started = requestReceiptSchema.parse(invoke(start));
  expect(invoke(status)).toMatchObject({ state: 'started', assignment: { id: assigned.requestId, workCycle: 1, sessionId: child },
    execution: { assignmentId: assigned.requestId, startedAt: expect.any(String) as unknown, workCycle: 1 } });
  expect(invoke(assign)).toMatchObject({ requestId: assigned.requestId, start: { state: 'started' } });
  expect(invoke(start)).toHaveProperty('requestId', started.requestId);
  const metadata = verbState.f.state();
  expect(metadata.requests.filter(item => item.command?.verb === 'task-start')).toHaveLength(1);
  metadata.execution!.next = null;
  verbState.f.setState(metadata, verbState.f.issues.get(8)!.body);
  expect(invoke(status)).toMatchObject({ state: 'started', next: 'implementer-8 publishes task-impl for this assignment/cycle' });
});

it('keeps the ordinary assignment handoff for standalone workers', () => {
  prepare(config => { config.topology.actors = { ...config.topology.actors, [role]: { placement: 'standalone' } }; });
  expect(invoke(assign)).toMatchObject({ next: 'Title the assigned thread: implementer-8' });
  expect(invoke(status)).toMatchObject({ phase: '⏳ pending — assigned; execution unverified', execution: null });
});

it('shows missing placement and checkpoint reconciliation before a backdated start can be attempted', () => {
  const store = prepare();
  hostThread({ threadId: child, parentThreadId: parent, relationshipToParent: 'subagent' });
  const assigned = assignmentReceiptSchema.parse(invoke(assign));
  const checkpoint = checkpointState(verbState.f.config, verbState.f.state());
  const body = verbState.f.issues.get(8)!.body;
  verbState.f.setState(checkpoint, body);
  const blocked = startProjectionSchema.parse(invoke(status));
  expect(blocked).toMatchObject({ state: 'blocked', execution: { startedAt: null, next: 'Review' },
    reason: expect.stringMatching(/cannot backdate.*Missing current delegate placement receipt/) as unknown,
    next: expect.stringContaining('After verified binding, implementer-8 reconciles the existing checkpoint') as unknown,
    nextCommand: expect.stringContaining('i247 state bind') as unknown });
  expect(invoke(assign)).toMatchObject({ requestId: assigned.requestId, start: { state: blocked.state, reason: blocked.reason, next: blocked.next, nextCommand: blocked.nextCommand } });
  expect(store.read()!.bindings[key]).toBeUndefined();
  expect(() => invoke(start)).toThrow('Missing current delegate placement receipt');

  bind(placement);
  const reconciles = startProjectionSchema.parse(invoke(status));
  expect(reconciles).toMatchObject({ state: 'blocked', phase: expect.stringContaining('checkpoint reconciliation required') as unknown, nextCommand: null,
    reason: expect.stringContaining('task-start cannot backdate it') as unknown, next: expect.stringContaining('reconciles the existing checkpoint') as unknown });
  expect(invoke(assign)).toMatchObject({ requestId: assigned.requestId, start: { state: reconciles.state, phase: reconciles.phase, reason: reconciles.reason, next: reconciles.next, nextCommand: null } });
  expect(() => invoke(start)).toThrow('Execution already recorded; cannot backdate start');
  const current = verbState.f.state();
  expect(current.assignment).toEqual(checkpoint.assignment);
  expect(current.execution).toEqual(checkpoint.execution);
  expect(current.requests.some(item => item.command?.verb === 'task-start' && item.command.exit === 0)).toBe(false);
});

it('uses normal config discovery for a placement hint from an in-memory assignment call', () => {
  prepare();
  hostThread({ threadId: child, parentThreadId: parent, relationshipToParent: 'subagent' });
  const config = structuredClone(readTrackedConfig(fixtureFile.path));
  const result = runTaskVerb(config, { role: parentRole, sessionId: parent }, { command: 'task-assign', projectId: config.id, issue: 8, targetRole: role, targetSession: child });
  expect(result.start?.nextCommand).toContain('i247 state bind');
  expect(result.start?.nextCommand).not.toContain('--config');
});

it.each([
  new Error('Host command unavailable'),
  { threadId: 'another-child', parentThreadId: parent, relationshipToParent: 'subagent' },
])('names the missing actual observation and keeps the assignment when the host read gives %j', observation => {
  prepare();
  hostThread(observation);
  const assigned = assignmentReceiptSchema.parse(invoke(assign));
  expect(assigned.start).toMatchObject({ state: 'blocked', nextCommand: null, next: expect.stringContaining('actual parent thread ID') as unknown });
  expect(invoke(status)).toMatchObject({ state: 'blocked', assignment: { id: assigned.requestId }, nextCommand: null });
});

it('names an observed but unregistered parent before suggesting a bind', () => {
  const store = prepare();
  hostThread({ threadId: child, parentThreadId: 'other-parent', relationshipToParent: 'subagent' });
  expect(assignmentReceiptSchema.parse(invoke(assign)).start).toMatchObject({ state: 'blocked', nextCommand: null, next: expect.stringContaining('Parent thread other-parent is unobserved') as unknown });
  store.update((state, save) => { state!.bindings = {}; save(state!); });
  expect(invoke(status)).toMatchObject({ state: 'blocked', nextCommand: null, next: expect.stringContaining('register the actual parent receipt first') as unknown });
});

it('routes confirmed placement to an operational writer when the parent lacks that permission', () => {
  prepare(config => { config.roles[parentRole].permissions = config.roles[parentRole].permissions.filter(permission => permission !== 'config.operational'); });
  hostThread({ threadId: child, parentThreadId: parent, relationshipToParent: 'subagent' });
  expect(assignmentReceiptSchema.parse(invoke(assign)).start).toMatchObject({ state: 'blocked', nextCommand: null, next: expect.stringContaining('role with config.operational') as unknown });
});


it('binds an observed Orca worker through state CLI and retains its launch identity in canonical assignment', () => {
  const store = prepare();
  const observe = vi.spyOn(orca, 'verifyOrcaPlacement').mockReturnValue({
    projectId: `github:${verbState.f.config.githubReadiness!.repository}`, terminalHandle: 'terminal',
  });
  try {
    const chat = { backend: 'orca', sessionId: parent, surface: 'chat' };
    invoke(['state', 'bind', ...project, ...owner, '--key', parentRole, '--value', parent, '--text', 'Native Orca chat',
      '--placement', JSON.stringify({ kind: 'standalone', role: parentRole, session: chat })]);
    expect(() => invoke(assign)).toThrow('pending dispatch');
    const session = { backend: 'orca', sessionId: child, surface: 'terminal', launchRef: { id: 'ctx_worker', lookupId: 'task_worker' } } as const;
    bind({ ...placement, kind: 'delegate', session, orca: { workCycle: 1, sha: 'a'.repeat(40), branch: 'refs/heads/worker', checkout: '/worker/worktree' } });
    expect(invoke(['state', 'status', ...project])).toHaveProperty('bindings', expect.arrayContaining([
      expect.objectContaining({ key, session }),
    ]));
    invoke(assign);
    expect(invoke(status)).toMatchObject({ assignment: { session, workCycle: 1 }, state: 'ready' });
    store.update((state, save) => { state!.bindings[key].status = 'stale'; save(state!); });
    expect(invoke(status)).toMatchObject({ state: 'blocked', next: expect.stringContaining('existing Orca task and dispatch') as unknown, nextCommand: null });
  } finally { observe.mockRestore(); }
});
