import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function makeBaseMerge(root: string, mode: 'clean' | 'overlap' | 'changed tree') {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=CI fixture', '-c', 'user.email=ci@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = (file: string, data: string) => {
    writeFileSync(join(root, file), data);
    git('add', file);
    git('commit', '-m', 'Fixture change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--initial-branch=main');
  const original = put('task.md', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n');
  git('switch', '-c', 'task');
  const source = put('task.md', 'one task\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n');
  git('switch', 'main');
  const base = mode === 'overlap'
    ? put('task.md', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine base\n')
    : put('base.md', 'Base update\n');
  git('switch', 'task');
  git('merge', '--no-commit', '--no-ff', 'main');
  if (mode === 'changed tree') {
    writeFileSync(join(root, 'task.md'), 'Different task change\n');
    git('add', 'task.md');
  }
  git('commit', '-m', 'Catch up with base');
  const head = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const mergeCommit = (first: string, second: string) => git('commit-tree', tree, '-p', first, '-p', second, '-m', 'Fixture merge');
  return { original, source, base, head, tree, mergeCommit };
}
