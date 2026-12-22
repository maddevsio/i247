import { z } from 'zod';
import * as checkout from '../../../src/task/checkout.js';
import { temporaryDirectory } from '../temp-directory.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, afterEach, beforeEach, expect, vi } from 'vitest';
import { runTaskVerb } from '../../../src/task/verbs.js';
import { githubFixture } from '../github-fixture.js';
import { actors, candidateSha, fixtureConfigFile } from '../fixture.js';

export const fixtureFile = fixtureConfigFile({ taskStartReceipt: true });
afterAll(fixtureFile.remove);

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
vi.mock('node:fs', async original => {
  const source = await original<typeof import('node:fs')>();
  return { ...source, renameSync: vi.fn(source.renameSync), rmSync: vi.fn(source.rmSync) };
});
export let f: ReturnType<typeof githubFixture>;
export let directory: ReturnType<typeof temporaryDirectory>;
export let main: string, own: string, common: string;
export let trees: { path: string; branch?: string; sha: string }[];
export const gitState = { refs: '', dirty: '', remote: '', failure: '', unique: '', onRemove: null as (() => never) | null };
export const run = (actor = actors.implementer) => runTaskVerb(f.config, actor, { command: 'task-cleanup', projectId: 'example', issue: 8 });
export const bind = (actor = actors.implementer, issue = 8, assignmentId = 'owned-work') => checkout.bindTaskCheckout('maddevsio/i247', issue, assignmentId, actor);
export const file = () => path.join(common, 'factory-checkouts', fs.readdirSync(path.join(common, 'factory-checkouts'))[0]);
export function changeRecord(value: Record<string, unknown>) {
  fs.writeFileSync(file(), JSON.stringify({ ...JSON.parse(fs.readFileSync(file(), 'utf8')), ...value }));
}
beforeEach(() => {
  vi.mocked(execFileSync).mockReset(); f = githubFixture();
  f.config.topology.actors = { ...f.config.topology.actors, implementer: { placement: 'standalone' } };
  fs.writeFileSync(fixtureFile.path, JSON.stringify(f.config));
  vi.mocked(checkout.bindTaskCheckout).mockRestore();
  f.issues.get(8)!.state = 'closed'; f.pull.merged = true;
  const state = f.state();
  state.requests.push({ id: 'published', digest: 'a'.repeat(64), publication: { pr: 17, status: 'published', sha: candidateSha, workCycle: 1, error: null } }); f.setState(state);
  directory = temporaryDirectory('bound-cleanup-');
  const root = fs.realpathSync(directory.path);
  main = path.join(root, 'main'); own = path.join(root, 'workers', 'own'); common = path.join(main, '.git');
  fs.mkdirSync(common, { recursive: true }); fs.mkdirSync(own, { recursive: true });
  trees = [{ path: main, branch: 'refs/heads/main', sha: candidateSha }, { path: own, branch: 'refs/heads/feature/task', sha: candidateSha }];
  gitState.refs = candidateSha; gitState.dirty = ''; gitState.remote = 'https://github.com/maddevsio/i247.git'; gitState.failure = ''; gitState.unique = '0';
  gitState.onRemove = null;
  vi.spyOn(process, 'cwd').mockReturnValue(own);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    return cleanupGit(args!);
  });
  bind();
});
afterEach(() => { vi.restoreAllMocks(); directory.remove(); });
function cleanupGit(args: NonNullable<Parameters<typeof execFileSync>[1]>) {
  if (args!.includes('rev-parse')) return common;
  if (args!.includes('remote')) return gitState.remote;
  if (args!.includes('list')) return trees.map(w => `worktree ${w.path}\0HEAD ${w.sha}\0${w.branch ? 'branch ' + w.branch : 'detached'}\0\0`).join('');
  if (args!.includes('status')) return gitState.dirty;
  if (args!.includes('rev-list')) { if (gitState.failure === 'ancestry') throw new Error('unknown commit'); return gitState.unique; }
  if (args!.includes('remove')) return removeWorktree();
  if (args!.includes('for-each-ref')) return gitState.refs;
  if (args!.includes('-D')) return deleteBranch();
  throw new Error('Unexpected git command: ' + args);
}

function removeWorktree() {

  expect(readCheckout()).toMatchObject({ plan: { sha: candidateSha, head: candidateSha, pr: 17, done: false } });
  if (gitState.failure === 'remove') throw new Error('remove uncertain');
  gitState.onRemove?.();
  if (gitState.failure !== 'remove-readback') { trees = trees.filter(w => w.path !== own); fs.rmSync(own, { recursive: true }); }
  if (gitState.failure === 'after-remove') throw new Error('remove outcome uncertain');
  if (gitState.failure === 'changed-after-remove') gitState.refs = 'b'.repeat(40);
  return '';

}

function deleteBranch() {

  if (gitState.failure === 'branch') throw new Error('branch uncertain');
  if (gitState.failure !== 'branch-readback') gitState.refs = '';
  if (gitState.failure === 'after-branch') throw new Error('branch outcome uncertain');
  return '';

}

const checkoutOutput = z.looseObject({ identity: z.record(z.string(), z.unknown()), token: z.string() });

export function readCheckout() {
  return checkoutOutput.parse(JSON.parse(fs.readFileSync(file(), 'utf8')));
}
