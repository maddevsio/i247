import { finishCooperativeCreation, recordCooperativeCreation } from '../../src/pr/cooperative-creation.js';
import { overrideExecResponse } from '../fixtures/ci/exec-response.js';
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import * as checkout from '../../src/task/checkout.js';
import { runTaskVerb } from '../../src/task/verbs.js';
import { githubFixture } from '../fixtures/github-fixture.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', async original => {
  const source = await original<typeof import('node:fs')>();
  return { ...source, rmSync: vi.fn(source.rmSync) };
});
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let directory: ReturnType<typeof temporaryDirectory>;
let own: string, common: string;
const successor = { ...actors.implementer, sessionId: 'successor' };
const start = (actor = actors.implementer) => runTaskVerb(f.config, actor, { command: 'task-start', projectId: 'example', issue: 8 });
const assign = (session = successor.sessionId) => runTaskVerb(f.config, actors.coordinator, { command: 'task-assign', projectId: 'example', issue: 8, targetRole: successor.role, targetSession: session });
const release = () => runTaskVerb(f.config, actors.coordinator, { command: 'task-release', projectId: 'example', issue: 8, targetRole: 'implementer' });
const records = () => fs.readdirSync(join(common, 'factory-checkouts'));
beforeEach(() => {
  f = githubFixture();
  vi.mocked(checkout.bindTaskCheckout).mockRestore();
  vi.mocked(checkout.releaseTaskCheckouts).mockRestore();
  directory = temporaryDirectory('checkout-successor-');
  common = join(directory.path, '.git'); own = join(directory.path, 'worker');
  fs.mkdirSync(common); fs.mkdirSync(own);
  vi.spyOn(process, 'cwd').mockReturnValue(own);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    if (args!.includes('rev-parse')) return common;
    if (args!.includes('remote')) return 'https://github.com/maddevsio/i247.git';
    if (args!.includes('list')) return `worktree ${directory.path}\0HEAD ${candidateSha}\0branch refs/heads/main\0\0worktree ${own}\0HEAD ${candidateSha}\0branch refs/heads/task\0\0`;
    return candidateSha;
  });
});
afterEach(() => { vi.restoreAllMocks(); directory.remove(); });

it('retains scoped PR creation against the worker branch and the same request', () => {
  const { config } = f;
  config.policy.labelPrefix = 'alpha:';
  const record = (head = 'task', title = 'Scoped candidate') => recordCooperativeCreation(config, f.state(), actors.implementer, 8, head, title);
  expect(record).toThrow('branch bound to the active worker checkout');
  checkout.bindTaskCheckout('maddevsio/i247', 8, f.state().assignment!.id, actors.implementer);
  expect(() => record('other')).toThrow('branch bound to the active worker checkout');
  const pending = record()!;
  expect(pending.command).toMatchObject({ verb: 'pr-create', finishedAt: null });
  expect(record()?.id).toBe(pending.id);
  expect(() => record('task', 'New title')).toThrow('Repeat the original scoped PR creation request');

  const finish = (pr: number) => {
    const state = f.state();
    finishCooperativeCreation(config, state, state.requests.find(request => request.id === pending.id), pr);
  };
  finish(17);
  const version = f.state().version;
  finish(17);
  expect(f.state().version).toBe(version);
  expect(record()?.command).toMatchObject({ pr: 17, exit: 0 });
  expect(() => finish(18)).toThrow('differs from the locally recorded PR');
});

it('refuses an incomplete Git worktree record before binding ownership', () => {
  overrideExecResponse((_command, args) => args?.includes('list') ? `worktree ${own}\0\0` : undefined);
  expect(start).toThrow('Incomplete Git worktree record');
});

it('releases a predecessor on confirmed successor assignment, binds its branch and refuses stale writes', () => {
  checkout.releaseTaskCheckouts('maddevsio/i247', 8, f.state());
  start();
  release();
  expect(records()).toHaveLength(1);
  assign();
  expect(f.state().assignmentHistory![0].checkoutReleasedAt).toBeTruthy();
  expect(records()).toEqual([]);
  start(successor);
  expect(records()).toHaveLength(1);
  expect(() => start()).toThrow('Current owned assignment required');
  expect(() => runTaskVerb(f.config, actors.implementer, { command: 'task-impl', projectId: 'example', issue: 8, pr: 17, summary: 'stale' })).toThrow('Current owned assignment required');
  expect(assign().result).toMatchObject({ status: 'already assigned' });
  expect(records()).toHaveLength(1);
  release(); assign('third-session');
  start({ ...successor, sessionId: 'third-session' });
  expect(records()).toHaveLength(1);
});

it('recovers local release on an assignment retry after disk failure', () => {
  start(); release();
  const original = vi.mocked(fs.rmSync).getMockImplementation()!;
  const remove = vi.spyOn(fs, 'rmSync').mockImplementation((file, options) => {
    if (String(file).includes('factory-checkouts')) throw new Error('disk failure');
    original(file, options);
  });
  expect(assign).toThrow('disk failure');
  remove.mockRestore();
  expect(records()).toHaveLength(1);
  assign();
  expect(records()).toEqual([]);
  start(successor);
});

it('preserves unrelated task reservations and unconfirmed release history', () => {
  checkout.bindTaskCheckout('maddevsio/i247', 99, 'other-task', actors.implementer);
  release();
  const state = f.state();
  checkout.releaseTaskCheckouts('maddevsio/i247', 8, state);
  expect(records()).toHaveLength(1);
  assign();
  expect(records()).toHaveLength(1);
  expect(() => start(successor)).toThrow('another task/session');
});

function reviewCycle() {
  const input = { projectId: 'example', issue: 8 };
  runTaskVerb(f.config, actors.implementer, { ...input, command: 'task-impl', pr: 17, summary: 'Candidate ready' });
  fs.rmSync(join(common, 'factory-checkouts', records()[0]));
  f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'DECISION', meaning: 'Review', source: 'review', next: 'Review', requiredForDelivery: false });
  const replacement = join(directory.path, 'replacement');
  fs.mkdirSync(replacement);
  let listed = true;
  overrideExecResponse((command, args) => {
    if (command !== 'git') return;
    if (args?.includes('list')) {
      const first = listed ? `worktree ${own}\0HEAD ${candidateSha}\0detached\0\0` : '';
      return `worktree ${directory.path}\0HEAD ${candidateSha}\0branch refs/heads/main\0\0${first}worktree ${replacement}\0HEAD ${candidateSha}\0detached\0\0`;
    }
    if (args?.includes('status')) return '';
    if (args?.includes('rev-list')) return '0';
    if (!args?.includes('remove')) return;
    listed = false; fs.rmSync(own, { recursive: true }); return '';
  });
  return {
    replacement,
    assign: (actor = actors.reviewer) => runTaskVerb(f.config, actors.coordinator, { ...input, command: 'task-assign', targetRole: actor.role, targetSession: actor.sessionId }),
    release: () => runTaskVerb(f.config, actors.coordinator, { ...input, command: 'task-release', targetRole: actors.reviewer.role }),
    review: (verdict: string, actor = actors.reviewer) => runTaskVerb(f.config, actor, { ...input, command: 'review', pr: 17, verdict, notes: 'Independent check' }),
    cleanup: () => runTaskVerb(f.config, actors.reviewer, { ...input, command: 'task-cleanup' }),
  };
}

it('transfers the detached binding after release and reassignment and cleans the reviewed checkout', () => {
  const cycle = reviewCycle();
  const first = cycle.assign();
  cycle.review('changes');
  cycle.release();
  const second = cycle.assign();
  expect(second.requestId).not.toBe(first.requestId);
  const remove = vi.mocked(fs.rmSync).getMockImplementation()!;
  vi.mocked(fs.rmSync).mockImplementationOnce((file, options) => {
    if (String(file).includes('factory-checkouts')) throw new Error('binding removal failed');
    remove(file, options);
  });
  expect(() => cycle.review('approve')).toThrow('binding removal failed');
  expect(records()).toHaveLength(2);
  cycle.review('approve');
  expect(f.state().decisions.at(-1)).toMatchObject({ assignmentId: second.requestId, sha: candidateSha });
  expect(records()).toHaveLength(1);
  const receipt: unknown = JSON.parse(fs.readFileSync(join(common, 'factory-checkouts', records()[0]), 'utf8'));
  expect(receipt).toHaveProperty(['identity', 'assignmentId'], second.requestId);
  vi.mocked(process.cwd).mockReturnValue(cycle.replacement);
  expect(() => cycle.review('approve')).toThrow('already bound');
  f.issues.get(8)!.state = 'closed'; f.pull.merged = true;
  expect(() => cycle.cleanup()).toThrow('does not match');
  vi.mocked(process.cwd).mockReturnValue(own);
  expect(cycle.cleanup()).toMatchObject({ removed: [own] });
});

it('allows a replacement reviewer to publish when the previous checkout is unavailable', () => {
  const cycle = reviewCycle();
  cycle.assign();
  cycle.review('changes');
  cycle.release();
  const replacement = { ...actors.reviewer, sessionId: 'replacement' };
  const assigned = cycle.assign(replacement);
  expect(() => cycle.review('approve', replacement)).toThrow('another task/session');
  fs.rmSync(own, { recursive: true });
  vi.mocked(process.cwd).mockReturnValue(cycle.replacement);
  cycle.review('approve', replacement);
  expect(f.state().decisions.at(-1)).toMatchObject({ assignmentId: assigned.requestId, sha: candidateSha });
});
