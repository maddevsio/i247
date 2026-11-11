import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { decisionCarryover } from '../src/decision-carryover.js';
import { temporaryDirectory } from './temp-directory.js';
let directory: ReturnType<typeof temporaryDirectory>;
const identity = ['-c', 'user.name=Carry Test', '-c', 'user.email=carry@example.test', '-c', 'commit.gpgsign=false'];
const git = (args: string[], input?: string) => execFileSync('git', [...identity, ...args], { cwd: directory.path, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
const revision = () => git(['rev-parse', 'HEAD']).trim();
function commit(file: string, content: string) {
  writeFileSync(join(directory.path, file), content);
  git(['add', file]); git(['commit', '-m', file]);
  return revision();
}
beforeEach(() => {
  directory = temporaryDirectory('carry-real-git-');
  git(['init', '-b', 'main']);
  commit('message.js', "export const message = 'original';\n");
  git(['checkout', '-b', 'task']);
});
afterEach(() => directory.remove());
function beginBaseMerge(file: string, content: string) {
  const approved = commit(file, content);
  git(['checkout', 'main']);
  const base = commit('base.txt', 'base update\n');
  git(['checkout', 'task']); git(['merge', '--no-commit', '--no-ff', 'main']);
  return { approved, base, root: directory.path };
}
it('proves an actual clean base merge with byte-identical task patch', () => {
  const candidate = beginBaseMerge('task.txt', 'approved task\n');
  git(['commit', '-m', 'clean base merge']);
  expect(decisionCarryover({ ...candidate, head: revision() }, git).carry).toBe(true);
});
it('refuses a whitespace-only semantic edit in an otherwise clean base merge', () => {
  const candidate = beginBaseMerge('message.js', "export const message = 'hello world';\n");
  const head = commit('message.js', "export const message = 'hello  world';\n");
  const result = decisionCarryover({ ...candidate, head }, git);
  expect(result.carry).toBe(false);
  expect(result.recheck).toContain(`git show --remerge-diff ${head}`);
});
it('names every earlier non-clean merge when the last base merge is clean', () => {
  const approved = commit('message.js', "export const message = 'hello world';\n");
  git(['checkout', 'main']); commit('message.js', "export const message = 'base change';\n");
  git(['checkout', 'task']);
  const conflict = spawnSync('git', [...identity, 'merge', '--no-commit', '--no-ff', 'main'], { cwd: directory.path, encoding: 'utf8' });
  expect(conflict.status).toBe(1);
  expect(git(['ls-files', '--unmerged'])).toContain('\tmessage.js');
  const first = commit('message.js', "export const message = 'resolved once';\n");
  git(['checkout', 'main']); commit('second.txt', 'second base\n');
  git(['checkout', 'task']); git(['merge', '--no-commit', '--no-ff', 'main']);
  const second = commit('message.js', "export const message = 'resolved twice';\n");
  git(['checkout', 'main']); const base = commit('third.txt', 'third base\n');
  git(['checkout', 'task']); git(['merge', '--no-ff', 'main', '-m', 'clean final merge']);
  const head = revision();
  const result = decisionCarryover({ approved, head, base, root: '/target/notetaker' }, git);
  expect(result.carry).toBe(false);
  expect(result.recheck).toContain(`git show --remerge-diff ${first}; git show --remerge-diff ${second}`);
  expect(result.recheck).not.toContain(`git show --remerge-diff ${head}`);
});
