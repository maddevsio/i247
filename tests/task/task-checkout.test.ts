import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import * as checkout from '../../src/task/task-checkout.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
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

it('refuses an incomplete Git worktree record before binding ownership', () => {
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) =>
    args?.includes('list') ? `worktree ${own}\0\0` : transport(command, args, options));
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
