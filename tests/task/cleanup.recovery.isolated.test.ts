import { directory, gitState, main, own, readCheckout, run, trees } from '../fixtures/task/cleanup.js';
import * as fs from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { candidateSha } from '../fixtures/fixture.js';

function readOnlyCache() {
  const cache = join(own, 'cache');
  const module = join(cache, 'module');
  fs.mkdirSync(module, { recursive: true });
  fs.writeFileSync(join(module, 'source'), 'module', { mode: 0o444 });
  fs.writeFileSync(join(own, '.git'), 'gitdir: /missing/worktree/metadata');
  fs.chmodSync(module, 0o555);
  fs.chmodSync(cache, 0o555);
  return { cache, module };
}

function failGitRemoval(afterUnregistration: () => void) {
  gitState.onRemove = () => {
    trees.pop();
    afterUnregistration();
    throw new Error(`error: failed to delete '${own}': Permission denied`);
  };
}

it('removes the remaining cache and unchanged branch in the same call', () => {
  const { cache } = readOnlyCache();
  failGitRemoval(() => expect(fs.statSync(cache).mode & 0o777).toBe(0o555));
  expect(run()).toMatchObject({ removed: [own, 'feature/task'] });
  expect(fs.existsSync(own)).toBe(false);
  expect(trees).toHaveLength(1);
  expect(gitState.refs).toBe('');
});

function startMainRetry() {
  gitState.failure = 'remove';
  expect(() => run()).toThrow('remove uncertain');
  trees.pop(); // Model the interruption after Git unregistered the worktree.
  vi.mocked(process.cwd).mockReturnValue(main);
  gitState.failure = '';
}

it('recovers after restarting from main, preserving linked targets and file modes', () => {
  const { module } = readOnlyCache();
  const outside = join(directory.path, 'outside');
  fs.mkdirSync(outside, { mode: 0o555 });
  fs.symlinkSync(outside, join(own, 'link'));
  startMainRetry();
  vi.mocked(fs.rmSync).mockImplementationOnce(target => {
    expect(target).toBe(own);
    expect(fs.statSync(module).mode & 0o777).toBe(0o755);
    expect(fs.statSync(join(module, 'source')).mode & 0o777).toBe(0o444);
  });
  expect(() => run()).toThrow('removal readback failed');
  expect(readCheckout()).toHaveProperty('plan.done', false);
  expect(run()).toMatchObject({ removed: [own, 'feature/task'] });
  expect(fs.statSync(outside).mode & 0o777).toBe(0o555);
  expect(run()).toMatchObject({ removed: [] });
});

it.each(['checkout', 'parent'])('refuses a remainder reached through a symlink at its %s', location => {
  startMainRetry();
  const from = location === 'checkout' ? own : dirname(own);
  const moved = join(directory.path, 'moved');
  fs.renameSync(from, moved);
  fs.symlinkSync(moved, from);
  expect(() => run()).toThrow('directory was replaced');
  expect(fs.readlinkSync(from)).toBe(moved);
  expect(gitState.refs).toBe(candidateSha);
});

it.each(['changed', 'in use'])('preserves the remainder when the branch is %s', reason => {
  failGitRemoval(() => {
    if (reason === 'changed') gitState.refs = 'b'.repeat(40);
    else trees.push({ path: '/other/worker', sha: candidateSha, branch: 'refs/heads/feature/task' });
  });
  expect(() => run()).toThrow(reason);
  expect(fs.statSync(own).isDirectory()).toBe(true);
  expect(() => { vi.mocked(process.cwd).mockReturnValue(main); run(); }).toThrow(reason);
  expect(readCheckout()).toHaveProperty('plan.done', false);
});
