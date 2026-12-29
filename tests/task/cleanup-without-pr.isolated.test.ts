import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { runCli } from '../../src/cli/cli.js';
import * as checkout from '../../src/task/checkout.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { fixtureConfigFile } from '../fixtures/fixture.js';
import { githubFixture, pendingPublicationState } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

async function releasedCheckout(behind = false, tracked = false) {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  const directory = temporaryDirectory('released-checkout-');
  onTestFinished(directory.remove);
  const main = fs.realpathSync(directory.path);
  const worker = join(main, 'worker');
  const remote = join(main, 'remote.git');
  const git = (...args: string[]) => actual.execFileSync('git', ['-C', main, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'dev');
  git('config', 'user.name', 'Cleanup Test');
  git('config', 'user.email', 'cleanup@example.invalid');
  git('remote', 'add', 'origin', 'https://github.com/maddevsio/i247.git');
  git('commit', '--allow-empty', '-m', 'Base');
  git('worktree', 'add', '-b', 'task/8', worker);
  if (behind) git('commit', '--allow-empty', '-m', 'Advance dev');
  git('switch', '-c', 'primary');
  if (tracked) commitTrackedDirectory(git, worker);
  git('clone', '--bare', '--single-branch', '-b', 'dev', main, remote);
  // Keep the fixture artifacts outside the managed worktree.
  const f = githubFixture();
  vi.mocked(checkout.bindTaskCheckout).mockRestore();
  f.config.topology.actors = { ...f.config.topology.actors, implementer: { placement: 'standalone' } };
  f.config.delivery.targetBranch = 'dev';
  const config = fixtureConfigFile({ taskStartReceipt: true });
  onTestFinished(config.remove);
  fs.writeFileSync(config.path, JSON.stringify(f.config));
  const output = vi.fn<(text: string) => void>();
  const command = (verb: string, coordinator = false, ...args: string[]) => runCli([
    '--config', config.path, '--role', coordinator ? 'coordinator' : 'implementer',
    '--session', coordinator ? 'director' : 'builder', '--issue', '8', verb, ...args
  ], output);
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  const controls = { openPull: false, offline: false, beforeGit: vi.fn<(args: readonly string[]) => void>() };
  onTestFinished(() => { vi.restoreAllMocks(); });
  vi.mocked(execFileSync).mockImplementation((program, args, options) => {
    if (program === process.execPath) {
      expect(args?.[3]).toMatch(/\/cleanup-ref\.js$/);
      controls.beforeGit(['update-ref', args![5]]);
      const sourceArgs = args!.map(arg => arg.replace(/\/cleanup-ref\.js$/, '/cleanup-ref.ts'));
      return actual.execFileSync(program, ['--import', 'tsx', ...sourceArgs], { ...options, cwd: join(import.meta.dirname, '../..') });
    }
    if (program === 'git') controls.beforeGit(args!);
    if (program === 'git' && args?.[0] === 'ls-remote') {
      if (controls.offline) throw new Error('offline');
      expect(args[3]).toBe('https://github.com/maddevsio/i247.git');
      return git('ls-remote', '--refs', '--', remote, ...args.slice(4));
    }
    if (program === 'gh' && args?.[1]?.includes('/pulls?state=open')) return JSON.stringify(controls.openPull ? [{ number: 17 }] : []);
    if (program === 'git') return actual.execFileSync(program, args!, options);
    return transport(program, args, options);
  });
  vi.spyOn(process, 'cwd').mockReturnValue(main);
  const start = () => command('task-start', false, '--checkout', worker);
  const close = () => Object.assign(f.issues.get(8)!, { state: 'closed', state_reason: 'not_planned' });
  const release = () => command('task-release', true, '--target-role', 'implementer');
  const cleanup = async (path?: string) => command('task-cleanup', false, ...(path ? ['--checkout', path] : []));
  const receipts = join(main, '.git', 'factory-checkouts');
  const receiptPath = () => join(receipts, fs.readdirSync(receipts)[0]);
  const receipt = () => JSON.parse(fs.readFileSync(receiptPath(), 'utf8')) as { plan: unknown; branch: string | null };
  return { worker, main, remote, git, f, start, close, release, cleanup, output, controls, receiptPath, receipt };
}

function commitTrackedDirectory(git: (...args: string[]) => string, worker: string) {
  const nested = join(worker, 'tracked');
  fs.mkdirSync(nested);
  fs.writeFileSync(join(nested, 'file'), 'preserved in dev');
  fs.writeFileSync(join(worker, 'root-file'), 'removed by initial Git cleanup');
  git('-C', worker, 'add', 'tracked', 'root-file');
  git('-C', worker, 'commit', '-m', 'Add tracked directory');
  git('branch', '-f', 'dev', 'task/8');
}

async function readyCheckout(behind = false, tracked = false) {
  const fixture = await releasedCheckout(behind, tracked);
  await fixture.start();
  fixture.close();
  await fixture.release();
  expect(fixture.f.state().assignment?.active).toBe(false);
  expect(fs.existsSync(fixture.worker)).toBe(true);
  return fixture;
}

it.each([false, true])('retires a released worktree from the CLI (behind dev: %s)', async behind => {
  const { cleanup, worker, git, output, receipt, controls, main } = await readyCheckout(behind);
  const sha = git('rev-parse', 'task/8');
  const pending = { kind: 'no-pr', sha, baseSha: git('rev-parse', 'dev'), baseRef: 'refs/heads/dev', done: false };
  controls.beforeGit.mockImplementation(args => {
    if (args.includes('remove') || args.includes('update-ref')) expect(receipt().plan).toEqual(pending);
  });
  await cleanup(worker);
  expect(output.mock.lastCall?.[0]).toContain(`Removed ${worker} and task/8; finish`);
  expect(fs.existsSync(worker)).toBe(false);
  expect(git('branch', '--list', 'task/8')).toBe('');
  expect(git('worktree', 'list')).not.toContain(worker);
  expect(receipt().plan).toEqual({ ...pending, done: true });
  await cleanup();
  expect(output.mock.lastCall?.[0]).toContain('nothing to remove; finish');
  git('worktree', 'add', '-b', 'task/8', worker);
  checkout.bindTaskCheckout('maddevsio/i247', 9, 'new-worker', { role: 'implementer', sessionId: 'other' }, worker);
  expect(git('worktree', 'list')).toContain(main);
});

it('refuses while ownership is active, on completed closure, and for pending publication', async () => {
  const { start, close, release, cleanup, worker, receipt, f } = await releasedCheckout();
  await start();
  close();
  await expect(cleanup(worker)).rejects.toThrow('released implementer');
  await release();
  Object.assign(f.issues.get(8)!, { state_reason: 'completed' });
  await expect(cleanup(worker)).rejects.toThrow('not planned');
  close();
  const state = f.state();
  state.requests.push(pendingPublicationState('pending').requests[0]);
  f.setState(state);
  await expect(cleanup(worker)).rejects.toThrow('ambiguous PR publication');
  expect(receipt().plan).toBeNull();
});

it('refuses open PRs, live remote branches, unavailable refs and commits absent from the live base', async () => {
  const { controls, cleanup, worker, remote, git, receipt } = await readyCheckout();
  controls.openPull = true;
  await expect(cleanup(worker)).rejects.toThrow('open PR');
  controls.openPull = false;
  controls.offline = true;
  await expect(cleanup(worker)).rejects.toThrow('evidence unavailable');
  controls.offline = false;
  git('--git-dir', remote, 'branch', 'task/8', 'dev');
  await expect(cleanup(worker)).rejects.toThrow('same-name remote branch');
  git('--git-dir', remote, 'branch', '-D', 'task/8');
  git('--git-dir', remote, 'branch', '-m', 'dev', 'elsewhere');
  await expect(cleanup(worker)).rejects.toThrow('base ref unavailable');
  git('--git-dir', remote, 'branch', '-m', 'elsewhere', 'dev');
  git('-C', worker, 'commit', '--allow-empty', '-m', 'Local only');
  await expect(cleanup(worker)).rejects.toThrow('not proven preserved');
  expect(receipt()).toMatchObject({ plan: null, branch: 'refs/heads/task/8' });
});

it('refuses dirty, locked, rebound and replaced worktrees', async () => {
  const { cleanup, worker, git, receipt, receiptPath } = await readyCheckout();
  const untracked = join(worker, 'untracked');
  fs.writeFileSync(untracked, 'local data');
  await expect(cleanup(worker)).rejects.toThrow('dirty');
  fs.unlinkSync(untracked);
  git('worktree', 'lock', '--reason', 'In use', worker);
  await expect(cleanup(worker)).rejects.toThrow('locked');
  git('worktree', 'unlock', worker);
  const other = join(receiptPath(), '..', 'other.json');
  fs.copyFileSync(receiptPath(), other);
  await expect(cleanup(worker)).rejects.toThrow('another task/session');
  fs.unlinkSync(other);
  const record = receipt();
  fs.writeFileSync(receiptPath(), JSON.stringify({ ...record, branch: null }));
  await expect(cleanup(worker)).rejects.toThrow('owned local branch');
  fs.writeFileSync(receiptPath(), JSON.stringify(record));
  fs.renameSync(worker, worker + '-old');
  fs.symlinkSync(worker + '-old', worker);
  await expect(cleanup(worker)).rejects.toThrow('does not match');
  fs.unlinkSync(worker);
  fs.mkdirSync(worker);
  await expect(cleanup(worker)).rejects.toThrow('replaced');
  expect(receipt()).toEqual(record);
});

it('resumes a partially removed checkout and refuses replacement paths and refs', async () => {
  const { cleanup, worker, git, remote, receipt, controls, output } = await readyCheckout();
  const original = git('rev-parse', 'task/8');
  controls.beforeGit.mockImplementation(args => {
    if (args.includes('update-ref')) throw new Error('interrupted before branch deletion');
  });
  await expect(cleanup(worker)).rejects.toThrow('interrupted before branch deletion');
  expect(fs.existsSync(worker)).toBe(false);
  expect(receipt().plan).toMatchObject({ sha: original, done: false });
  controls.beforeGit.mockReset();
  fs.mkdirSync(worker);
  await expect(cleanup()).rejects.toThrow('directory was replaced');
  fs.rmdirSync(worker);
  git('commit', '--allow-empty', '-m', 'Replacement');
  const replacement = git('rev-parse', 'HEAD');
  git('branch', '-f', 'task/8', replacement);
  await expect(cleanup()).rejects.toThrow('branch changed');
  git('branch', '-f', 'task/8', original);
  git('push', remote, 'HEAD:refs/heads/dev');
  await expect(cleanup()).rejects.toThrow('base differs');
  git('--git-dir', remote, 'update-ref', 'refs/heads/dev', original);
  controls.beforeGit.mockImplementation(args => {
    if (args.includes('update-ref')) git('update-ref', 'refs/heads/task/8', replacement);
  });
  await expect(cleanup()).rejects.toThrow('Local branch changed or could not be locked');
  expect(git('rev-parse', 'task/8')).toBe(replacement);
  git('branch', '-f', 'task/8', original);
  controls.beforeGit.mockReset();
  await cleanup();
  expect(output.mock.calls.flat().join('')).toContain('Removed task/8; finish');
});

it('rejects the delivery base as a task branch and a symbolic replacement ref', async () => {
  const { cleanup, worker, git, remote, receiptPath, receipt, controls } = await readyCheckout();
  const original = receipt();
  git('--git-dir', remote, 'branch', 'task/8', 'dev');
  fs.writeFileSync(receiptPath(), JSON.stringify({ ...original, branch: 'refs/heads/dev' }));
  await expect(cleanup(worker)).rejects.toThrow('delivery base branch');
  fs.writeFileSync(receiptPath(), JSON.stringify(original));
  git('--git-dir', remote, 'branch', '-D', 'task/8');
  controls.beforeGit.mockImplementation(args => {
    if (args.includes('update-ref')) throw new Error('interrupted');
  });
  await expect(cleanup(worker)).rejects.toThrow('interrupted');
  controls.beforeGit.mockReset();
  git('symbolic-ref', 'refs/heads/task/8', 'refs/heads/dev');
  await expect(cleanup()).rejects.toThrow('became symbolic');
  expect(git('symbolic-ref', 'refs/heads/task/8')).toBe('refs/heads/dev');
});

it('rechecks publication after writing the plan, before removing the worktree', async () => {
  const { controls, cleanup, f, receipt, worker } = await readyCheckout();
  controls.beforeGit.mockImplementation(args => {
    if (args[0] !== 'ls-remote' || receipt().plan !== null) return;
    const state = f.state();
    const request = pendingPublicationState('concurrent-pr').requests[0];
    request.publication!.status = 'published';
    state.requests.push(request);
    f.pull.merged = true;
    f.setState(state);
  });
  await expect(cleanup(worker)).rejects.toThrow('publication changed');
  expect(fs.existsSync(worker)).toBe(true);
  expect(receipt().plan).toMatchObject({ done: false });
});

it('refuses local branch removal if Git reports success while the worktree remains', async () => {
  const { cleanup, receipt, worker, git } = await readyCheckout();
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((program, args, options) => {
    if (program === 'git' && args?.includes('remove')) return '';
    return transport(program, args, options);
  });
  await expect(cleanup(worker)).rejects.toThrow('Worktree removal readback failed');
  expect(receipt().plan).toMatchObject({ done: false });
  expect(git('branch', '--list', 'task/8')).toContain('task/8');
});

it('refuses a symlink put in place of the worktree during the live ref check', async () => {
  const { controls, cleanup, worker, receipt } = await readyCheckout();
  controls.beforeGit.mockImplementation(args => {
    if (args[0] !== 'ls-remote') return;
    fs.renameSync(worker, worker + '-old');
    fs.symlinkSync(worker + '-old', worker);
  });
  await expect(cleanup(worker)).rejects.toThrow('directory or local branch changed');
  expect(receipt().plan).toBeNull();
});

it('resumes when real Git unregisters a worktree with a read-only tracked directory', async () => {
  const fixture = await readyCheckout(false, true);
  const { git, worker, cleanup, receipt, output } = fixture;
  const nested = join(worker, 'tracked');
  fs.chmodSync(nested, 0o555);
  try {
    await expect(cleanup(worker)).rejects.toThrow();
    expect(fs.existsSync(join(nested, 'file'))).toBe(true);
    expect(git('worktree', 'list')).not.toContain(worker);
    expect(receipt().plan).toMatchObject({ done: false });
  } finally {
    fs.chmodSync(nested, 0o755);
  }
  const metadata = join(worker, '.git');
  fs.mkdirSync(metadata);
  await expect(cleanup()).rejects.toThrow('Unexpected Git metadata');
  fs.rmdirSync(metadata);
  const untracked = join(worker, 'recent-local-data');
  fs.writeFileSync(untracked, 'preserve this file');
  await expect(cleanup()).rejects.toThrow('remainder contains local changes');
  expect(fs.readFileSync(untracked, 'utf8')).toBe('preserve this file');
  fs.unlinkSync(untracked);
  const tracked = join(nested, 'file');
  fs.writeFileSync(tracked, 'changed after partial removal');
  await expect(cleanup()).rejects.toThrow('remainder contains local changes');
  fs.writeFileSync(tracked, 'preserved in dev');
  await cleanup();
  expect(output.mock.lastCall?.[0]).toContain(`Removed ${worker} and task/8; finish`);
  expect(fs.existsSync(worker)).toBe(false);
});

it('preserves a symbolic replacement with the recorded SHA at transaction entry', async () => {
  const { cleanup, worker, git, receipt, controls } = await readyCheckout();
  controls.beforeGit.mockImplementation(args => {
    if (args[0] === 'update-ref') git('symbolic-ref', 'refs/heads/task/8', 'refs/heads/dev');
  });
  await expect(cleanup(worker)).rejects.toThrow('changed type or tip');
  expect(git('symbolic-ref', 'refs/heads/task/8')).toBe('refs/heads/dev');
  expect(receipt().plan).toMatchObject({ done: false });
});
