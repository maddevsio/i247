import { runTaskVerb } from '../src/task-verbs.js';
import { temporaryDirectory } from './temp-directory.js';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli.js';
import { githubFixture } from './github-fixture.js';
import { actors, candidateSha } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let directory: ReturnType<typeof temporaryDirectory>;
let main: string, own: string, common: string;
let trees: { path: string; branch?: string; sha: string }[];
let refs: string, dirty: string, remote: string, failure: string;
const originalCwd = process.cwd();
const run = (actor = actors.implementer) => runTaskVerb(f.config, actor, { command: 'task-cleanup', projectId: 'sample', issue: 8 });
beforeEach(() => {
  vi.mocked(execFileSync).mockReset();
  f = githubFixture();
  f.issues.get(8)!.state = 'closed'; f.pull.merged = true;
  const state = f.state();
  state.requests.push({ id: 'published', digest: 'a'.repeat(64), publication: { pr: 17, status: 'published', sha: candidateSha, workCycle: 1, error: null } });
  f.setState(state);
  directory = temporaryDirectory('cleanup-');
  main = path.join(directory.path, 'main'); own = path.join(directory.path, 'own'); common = path.join(main, '.git');
  fs.mkdirSync(common, { recursive: true }); fs.mkdirSync(own);
  trees = [{ path: main, branch: 'refs/heads/main', sha: candidateSha }, { path: own, branch: 'refs/heads/feature/task', sha: candidateSha }];
  refs = candidateSha; dirty = ''; remote = 'https://github.com/maddevsio/project-24-7.git'; failure = '';
  vi.spyOn(process, 'cwd').mockReturnValue(own);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    if (args!.includes('rev-parse')) return common;
    if (args!.includes('remote')) return remote;
    if (args!.includes('list')) return trees.map(w => `worktree ${w.path}\0HEAD ${w.sha}\0${w.branch ? 'branch ' + w.branch : 'detached'}\0\0`).join('');
    if (args!.includes('status')) return dirty;
    if (args!.includes('remove')) {
      if (failure === 'remove') throw new Error('remove uncertain');
      trees = trees.filter(w => w.path !== own);
      return '';
    }
    if (args!.includes('for-each-ref')) return refs;
    if (args!.includes('branch')) {
      if (failure === 'branch') throw new Error('branch uncertain');
      refs = ''; return '';
    }
    throw new Error('Unexpected git command: ' + args);
  });
});
afterEach(() => { vi.restoreAllMocks(); directory.remove(); });
it('removes only the caller checkout and branch, supports JSON and idempotent restart', () => {
  const write = vi.fn();
  const args = ['--config', path.join(originalCwd, 'examples/factory.yaml'), '--role', 'implementer', '--session', 'builder', '--project', 'sample', '--issue', '8', 'task-cleanup'];
  runCli([...args, '--format', 'json'], write);
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ removed: [own, 'feature/task'] });
  expect(trees).toHaveLength(1); expect(refs).toBe('');
  vi.mocked(process.cwd).mockReturnValue(main);
  expect(run()).toMatchObject({ removed: [], next: expect.stringContaining('nothing to remove') });
  runCli(args, write);
  expect(write.mock.calls[1][0]).toMatch(/^next: .*nothing to remove.*\n$/);
});
it('refuses until merged and closed, missing publication, wrong ownership and unauthorized roles', () => {
  f.issues.get(8)!.state = 'open'; expect(() => run()).toThrow('merged PR and closed');
  f.issues.get(8)!.state = 'closed'; f.pull.merged = false; expect(() => run()).toThrow('merged PR and closed');
  f.pull.merged = true;
  const state = f.state(); state.requests = []; f.setState(state); expect(() => run()).toThrow('merged PR and closed');
  expect(() => run({ ...actors.implementer, sessionId: 'foreign' })).toThrow('own task');
  expect(() => run(actors.coordinator)).toThrow('Forbidden');
  expect(() => run({ role: 'unknown', sessionId: 'unknown' })).toThrow('Forbidden');
  f.issues.get(8)!.body = 'Legacy'; expect(() => run()).toThrow('own task');
  expect(() => runTaskVerb(f.config, actors.implementer, { command: 'task-cleanup', projectId: 'missing', issue: 8 })).toThrow('BODY contract');
  delete f.config.projects.sample.githubReadiness; expect(() => run()).toThrow('BODY contract');
});
it.each(['reviewer', 'acceptor'])('allows the independently assigned %s to clean their own checkout', role => {
  const actor = { role, sessionId: role };
  const state = f.state(); state.decisionAssignments.push({ ...state.assignment!, role, sessionId: role }); f.setState(state);
  expect(run(actor)).toMatchObject({ removed: [own, 'feature/task'] });
});
it('rejects foreign repositories, main checkout, detached or unlisted cwd and dirty/changed worktrees', () => {
  remote = 'git@github.com:other/repo.git'; expect(() => run()).toThrow('repository'); remote = 'git@github.com:maddevsio/project-24-7.git';
  vi.mocked(process.cwd).mockReturnValue(main); expect(run()).toMatchObject({ removed: [] });
  vi.mocked(process.cwd).mockReturnValue(directory.path); expect(run()).toMatchObject({ removed: [] });
  vi.mocked(process.cwd).mockReturnValue(own); delete trees[1].branch; expect(() => run()).toThrow('own branch');
  trees[1].branch = 'refs/heads/main'; expect(() => run()).toThrow('own branch');
  trees[1].branch = 'refs/heads/feature/task'; dirty = '?? file'; expect(() => run()).toThrow('dirty');
});
it('exposes removal and branch failures without guessing orphan branches on restart', () => {
  failure = 'remove'; expect(() => run()).toThrow('remove uncertain');
  failure = 'branch'; expect(() => run()).toThrow('branch uncertain');
  vi.mocked(process.cwd).mockReturnValue(main);
  expect(run()).toMatchObject({ removed: [], next: 'nothing to remove; finish' });
  expect(refs).toBe(candidateSha);
});
it('refuses branch deletion when it changed or is checked out elsewhere after removal', () => {
  trees.push({ path: path.join(directory.path, 'other'), branch: 'refs/heads/feature/task', sha: candidateSha });
  expect(() => run()).toThrow('in use');
  trees.pop(); trees.push({ path: own, branch: 'refs/heads/feature/task', sha: candidateSha });
  refs = 'b'.repeat(40); expect(() => run()).toThrow('Local branch changed');
  trees.push({ path: own, branch: 'refs/heads/feature/task', sha: candidateSha }); refs = '';
  expect(run()).toMatchObject({ removed: [own] });
});
it('treats an already missing caller directory as a no-op and preserves unexpected cwd failures', () => {
  vi.mocked(process.cwd).mockReturnValue(path.join(directory.path, 'gone'));
  expect(run()).toMatchObject({ removed: [] });
  vi.mocked(process.cwd).mockImplementation(() => { throw new Error('unexpected cwd failure'); });
  expect(() => run()).toThrow('unexpected cwd failure');
});
