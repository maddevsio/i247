import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function run(root, command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options, shell: false });
  if (result.error || result.status !== 0) throw new Error(`Launcher command failed: ${command} ${args.join(' ')}`);
  return result.stdout;
}

export function sourceStamp(root) {
  const hash = createHash('sha256');
  const head = run(root, 'git', ['rev-parse', 'HEAD']).trim();
  hash.update(run(root, 'git', ['diff', '--no-ext-diff', '--binary', 'HEAD']));
  const files = run(root, 'git', ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean).sort();
  for (const file of files) hash.update(JSON.stringify([file, readFileSync(join(root, file)).toString('base64')]));
  return { sha: head, dirty: hash.digest('hex') };
}

export function savedStamp(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function lockHash(root) {
  return createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex');
}

export function currentBuild(root, stamp = sourceStamp(root)) {
  return existsSync(join(root, 'dist/main.js'))
    && JSON.stringify(savedStamp(join(root, 'dist/.build-stamp.json'))) === JSON.stringify(stamp);
}

export function requireCleanPrimary(root) {
  const git = join(root, '.git');
  if (!existsSync(git) || !statSync(git).isDirectory()) return;
  const status = run(root, 'git', ['status', '--porcelain', '--untracked-files=no', '--', 'src', 'bin', 'scripts/build', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json']);
  const files = status.split('\n').filter(Boolean).map(line => line.slice(3));
  if (files.length) throw new Error(`primary checkout has uncommitted changes in ${files.join(', ')}; a worker may be writing outside its worktree. Inspect the edits; preserve legitimate work by committing, stashing, or moving it to your linked worktree, then retry when the primary checkout is clean. If git pull is updating the checkout, wait for it to finish and retry.`);
}
