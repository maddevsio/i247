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
  const unlink = fs.unlinkSync;
  const retry = vi.spyOn(fs, 'unlinkSync').mockImplementation(target => {
    if (String(target).endsWith('/source')) {
      expect(fs.statSync(module).mode & 0o777).toBe(0o755);
      expect(fs.statSync(target).mode & 0o777).toBe(0o444);
      throw new Error('cleanup interrupted');
    }
    unlink(target);
  });
  expect(() => run()).toThrow('cleanup interrupted');
  retry.mockRestore();
  expect(readCheckout()).toHaveProperty('plan.done', false);
  expect(run()).toMatchObject({ removed: [own, 'feature/task'] });
  expect(fs.statSync(outside).mode & 0o777).toBe(0o555);
  expect(run()).toMatchObject({ removed: [] });
});

it('refuses when the ancestor changes after the verified checkout is opened', () => {
  const { cache, module } = readOnlyCache();
  startMainRetry();
  const workers = dirname(own);
  const moved = join(directory.path, 'moved');
  const read = fs.readdirSync;
  const redirect = vi.spyOn(fs, 'readdirSync').mockImplementation(((target: string, options?: object) => {
    const entries = read(target, options);
    if (target.startsWith('/proc/self/fd/') && fs.readlinkSync(target) === own) {
      fs.renameSync(workers, moved);
      fs.mkdirSync(cache, { recursive: true });
      fs.chmodSync(cache, 0o555);
    }
    return entries;
  }) as typeof fs.readdirSync);
  try {
    expect(() => run()).toThrow('directory was replaced');
    expect(fs.statSync(cache).mode & 0o777).toBe(0o555);
    expect(fs.readFileSync(join(moved, 'own', 'cache', 'module', 'source'), 'utf8')).toBe('module');
    expect(gitState.refs).toBe(candidateSha);
    expect(readCheckout()).toHaveProperty('plan.done', false);
  } finally {
    redirect.mockRestore();
    if (fs.existsSync(moved)) {
      fs.rmdirSync(cache);
      fs.rmdirSync(own);
      fs.rmdirSync(workers);
      fs.renameSync(moved, workers);
    }
    if (fs.existsSync(module)) fs.chmodSync(module, 0o755);
    if (fs.existsSync(cache)) fs.chmodSync(cache, 0o755);
  }
  expect(run()).toMatchObject({ removed: [own, 'feature/task'] });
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

it('keeps the plan when directory descriptor paths cannot be resolved', () => {
  startMainRetry();
  vi.spyOn(fs, 'readlinkSync').mockImplementationOnce(() => { throw new Error('descriptor paths unavailable'); });
  expect(() => run()).toThrow('directory was replaced or is unavailable');
  expect(fs.statSync(own).isDirectory()).toBe(true);
  expect(readCheckout()).toHaveProperty('plan.done', false);
});

it('checks the held directory identity again before removing its entry', () => {
  startMainRetry();
  const lstat = fs.lstatSync;
  const moved = join(directory.path, 'moved');
  const replace = vi.spyOn(fs, 'lstatSync').mockImplementation(((target: string, options: object) => {
    if (target.startsWith('/proc/self/fd/') && target.endsWith('/own')) {
      fs.renameSync(own, moved);
      fs.mkdirSync(own);
    }
    return lstat(target, options);
  }) as typeof fs.lstatSync);
  expect(() => run()).toThrow('directory was replaced');
  replace.mockRestore();
  expect(fs.statSync(moved).isDirectory()).toBe(true);
  expect(fs.statSync(own).isDirectory()).toBe(true);
  expect(gitState.refs).toBe(candidateSha);
});

it('refuses a different directory at the bound name after Git unregisters it', () => {
  const moved = join(directory.path, 'original');
  failGitRemoval(() => {
    fs.renameSync(own, moved);
    fs.mkdirSync(own);
    fs.writeFileSync(join(own, 'replacement'), 'keep');
  });
  expect(() => run()).toThrow('directory was replaced');
  expect(fs.readFileSync(join(own, 'replacement'), 'utf8')).toBe('keep');
  expect(fs.statSync(moved).isDirectory()).toBe(true);
});

it('requires removal readback before deleting the bound branch', () => {
  startMainRetry();
  const lstat = fs.lstatSync;
  const original = lstat(own);
  const readback = vi.spyOn(fs, 'lstatSync').mockImplementation(((target: string, options: object) => {
    const entry = lstat(target, options);
    return target === own && !entry ? original : entry;
  }) as typeof fs.lstatSync);
  expect(() => run()).toThrow('removal readback failed');
  readback.mockRestore();
  expect(gitState.refs).toBe(candidateSha);
  expect(run()).toMatchObject({ removed: ['feature/task'] });
});

it('keeps the plan if the held directory is still linked after rmdir', () => {
  startMainRetry();
  const stat = fs.fstatSync;
  const readback = vi.spyOn(fs, 'fstatSync').mockImplementation(((fd: number, options?: object) => {
    const info = stat(fd, options);
    return info.nlink === 0 ? { ...info, nlink: 2 } : info;
  }) as typeof fs.fstatSync);
  expect(() => run()).toThrow('directory was replaced');
  readback.mockRestore();
  expect(readCheckout()).toHaveProperty('plan.done', false);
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
