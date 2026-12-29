import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { deleteDirectRef } from '../../src/task/cleanup-ref.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

const branch = 'refs/heads/remove-me';

function repository(symbolic = false) {
  const temporary = temporaryDirectory('cleanup-ref-');
  onTestFinished(temporary.remove);
  const root = temporary.path;
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'dev');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'Base');
  if (symbolic) git('symbolic-ref', branch, 'refs/heads/dev');
  else git('branch', 'remove-me');
  return { root, git, sha: git('rev-parse', 'HEAD') };
}

it('deletes a direct ref and preserves the commit on dev', async () => {
  const { root, git, sha } = repository();
  await deleteDirectRef(root, branch, sha);
  expect(git('for-each-ref', '--format=%(refname)', branch)).toBe('');
  expect(git('rev-parse', 'refs/heads/dev')).toBe(sha);
});

it('aborts the prepared transaction and releases the lock for a symbolic ref', async () => {
  const { root, git, sha } = repository(true);
  await expect(deleteDirectRef(root, branch, sha)).rejects.toThrow('changed type or tip');
  expect(git('symbolic-ref', branch)).toBe('refs/heads/dev');
  git('update-ref', '--no-deref', branch, sha);
  await deleteDirectRef(root, branch, sha);
});

it('refuses when Git cannot prepare the transaction for the expected SHA', async () => {
  const { root, git, sha } = repository();
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'New tip');
  const replacement = git('rev-parse', 'HEAD');
  git('update-ref', branch, replacement);
  await expect(deleteDirectRef(root, branch, sha)).rejects.toThrow('could not be locked');
  expect(git('rev-parse', branch)).toBe(replacement);
});

it('refuses if Git exits without confirming commit', async () => {
  const { root, sha } = repository();
  const shim = join(root, 'git');
  writeFileSync(shim, `#!/bin/sh
if [ "$3" = update-ref ]; then
  printf 'prepare: ok\\n'
  cat >/dev/null
  exit 1
fi
printf 'refs/heads/remove-me\\t%s\\n' '${sha}'
`);
  chmodSync(shim, 0o700);
  vi.stubEnv('PATH', root + ':' + process.env.PATH);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  await expect(deleteDirectRef(root, branch, sha)).rejects.toThrow('did not confirm deletion');
});

it('refuses if Git cannot start', async () => {
  const { root, sha } = repository();
  vi.stubEnv('PATH', root);
  onTestFinished(() => { vi.unstubAllEnvs(); });
  await expect(deleteDirectRef(root, branch, sha)).rejects.toThrow('could not be locked');
});
