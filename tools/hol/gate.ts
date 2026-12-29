import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { readReuse, record, verified } from './evidence.ts';
import { successful } from './process.ts';
import { VERSION } from './profile.ts';
import { scan } from './runtime.ts';
import { GateError, passed, requireHol, summary } from './verdict.ts';

const errorExit = 2;

function git(cwd: string, ...args: string[]) {
  return successful('git', args, { cwd, timeout: 30000, reason: 'Git snapshot' });
}

function trackedBlobs(root: string, revision: string): Map<string, string> {
  const rows = git(root, 'ls-tree', '-r', '-z', revision).toString().split('\0').filter(Boolean);
  return new Map(rows.map(row => {
    const entry = /^(?:100644|100755|120000) blob ([a-f0-9]{40})\t([\s\S]+)$/.exec(row);
    requireHol(entry, 'unsupported Git snapshot entry');
    return [entry[2], entry[1]];
  }));
}

function snapshotBlob(path: string, source: string, symlink: boolean): string {
  const contents = symlink ? Buffer.from(readlinkSync(path)) : readFileSync(path);
  if (symlink) requireHol(!relative(source, resolve(dirname(path), contents.toString())).startsWith('..'),
    'Git snapshot link leaves tracked scope');
  return createHash('sha1').update(`blob ${contents.length}\0`).update(contents).digest('hex');
}

function snapshot(root: string, work: string, revision: string) {
  const source = join(work, 'source');
  mkdirSync(source);
  const blobs = trackedBlobs(root, revision);
  const input = git(root, 'archive', '--format=tar', revision);
  successful('tar', ['-xf', '-'], { cwd: source, input, timeout: 30000, reason: 'Git archive extraction' });
  const entries = readdirSync(source, { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory());
  requireHol(entries.length === blobs.size, 'Git archive differs from tracked scope');
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    requireHol(blobs.get(relative(source, path)) === snapshotBlob(path, source, entry.isSymbolicLink()),
      'Git archive differs from tracked scope');
  }
  return { source, tracked: new Set(blobs.keys()) };
}

function emit(message: string, env: NodeJS.ProcessEnv) {
  console.log(message);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `\n\n\`\`\`text\n${message}\n\`\`\`\n`);
}

function evaluate(root: string, work: string, revision: string, tree: string, env: NodeJS.ProcessEnv) {
  const target = `Revision ${revision} · tree ${tree}`;
  requireHol(!relative(root, work).startsWith('i247-hol-'), 'temporary scan output is inside the checkout');
  const previous = readReuse(tree, work, env);
  if (previous) {
    emit(`${summary(previous)}\n${target}\nReused successful run ${previous.run}, attempt ${previous.attempt}.`, env);
    verified(env);
    return 0;
  }
  const { source, tracked } = snapshot(root, work, revision);
  const result = scan(work, source, tracked, env.PATH ?? '/usr/bin:/bin');
  emit(`${summary(result)}\n${target}`, env);
  if (!passed(result)) return 1;
  record(tree, result, env);
  verified(env);
  return 0;
}

export function runGate(ref: string, root: string, env: NodeJS.ProcessEnv): number {
  try {
    const revision = git(root, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`).toString().trim();
    const tree = git(root, 'rev-parse', `${revision}^{tree}`).toString().trim();
    requireHol(/^[a-f0-9]{40}$/.test(revision) && /^[a-f0-9]{40}$/.test(tree), 'invalid Git snapshot identity');
    if (git(root, 'status', '--porcelain').length) console.log('Local changes are outside the tracked snapshot.');
    const work = mkdtempSync('/tmp/i247-hol-');
    try { return evaluate(root, work, revision, tree, env); }
    finally { rmSync(work, { recursive: true, force: true }); }
  } catch (error) {
    const message = error instanceof GateError ? error.message : 'scan workspace unavailable';
    emit(`HOL Guard ${VERSION} · ERROR · ${message}`, env);
    return errorExit;
  }
}
