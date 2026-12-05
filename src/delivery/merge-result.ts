import { requireIgnoredStateDirectory } from '../config/local-ignore.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { githubNumberSchema } from '../model/github-number.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VerbRefusal } from '../model/verb-refusal.js';

const sha = commitShaSchema;
export type MergePair = { pr: number; base: string; head: string };
const mergeRefShaLength = 12;

export function mergeResultRef(pair: MergePair) {
  githubNumberSchema.parse(pair.pr); sha.parse(pair.base); sha.parse(pair.head);
  return `refs/i247/merge-result/pr-${pair.pr}/${pair.base.slice(0, mergeRefShaLength)}/${pair.head.slice(0, mergeRefShaLength)}`;
}

/** Git-only preparation: the forge supplies transport and observations, never task identity. */
export function prepareMergeResult(pair: MergePair, options: { root: string; remote: string; directory: string; timeout: number }, publish: (ref: string, merge: string) => void) {
  const ref = mergeResultRef(pair);
  requireIgnoredStateDirectory(options.root, options.directory);
  const git = (args: string[], input?: string) => execFileSync('git', args, { cwd: options.root, input, encoding: 'utf8', timeout: options.timeout,
    env: { ...process.env, GIT_AUTHOR_NAME: 'i247', GIT_COMMITTER_NAME: 'i247', GIT_AUTHOR_EMAIL: 'factory@i247.invalid', GIT_COMMITTER_EMAIL: 'factory@i247.invalid', GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' }, stdio: ['pipe', 'pipe', 'pipe'] });
  git(['fetch', '--no-tags', '--no-write-fetch-head', options.remote, pair.base, pair.head]);
  let tree: string;
  try { tree = sha.parse(git(['merge-tree', '--write-tree', '--no-messages', pair.base, pair.head]).trim()); }
  catch (error) {
    if ((error as { status?: number }).status === 1) throw new VerbRefusal('Merge conflict: implementer merges base, resolves conflicts and republishes task-impl');
    throw error;
  }
  const merge = sha.parse(git(['commit-tree', tree, '-p', pair.base, '-p', pair.head], `i247 merge-result PR #${pair.pr}\n`).trim());
  mkdirSync(options.directory, { recursive: true });
  writeFileSync(join(options.directory, `${pair.pr}-${pair.base}-${pair.head}.merge-result`), JSON.stringify({ ...pair, ref, merge, tree }), { mode: 0o600, flush: true });
  publish(ref, merge);
  return merge;
}
