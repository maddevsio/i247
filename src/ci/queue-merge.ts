import { queueStatePath, requireIgnoredStateDirectory } from '../config/local-ignore.js';
import { commitShaSchema } from '../model/commit-sha.js';
import { repositoryAlias, repositoryStorageKey } from '../github/repository-alias.js';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from '../config/config.js';
import { github } from '../pr/pr-observation.js';
import { VerbRefusal } from '../model/verb-refusal.js';

type Settings = FactoryConfig['delivery']['queue'];
type Candidate = { root: string; repository: string; pr: number; head: string; base: string; ref: string; owner: string };
const sha = commitShaSchema;
const openPull = z.object({
  number: z.number(),
  state: z.literal('open'),
  draft: z.literal(false),
  merged: z.literal(false),
  head: z.object({ sha, ref: z.string(), repo: z.object({ full_name: z.string().transform(repositoryAlias) }) }),
});
const queueBinding = z.object({
  version: z.literal(1),
  repository: z.string().transform(repositoryStorageKey),
  pr: z.number(),
  head: sha,
  ref: z.string(),
});
const queuePlan = queueBinding.extend({ base: sha, merge: sha }).strict();


/** Prepare objects without a checkout, durably retain the candidate before its leased push. */
export function prepareQueueMerge(candidate: Candidate, settings: Settings) {
  const { root, repository, pr, head, base, ref, owner } = candidate;
  sha.parse(head);  sha.parse(base);
  const git = (args: string[], input?: string) => execFileSync('git', args, { cwd: root, encoding: 'utf8', input,
    timeout: settings.gitTimeoutMs, env: { ...process.env, GIT_AUTHOR_NAME: settings.commitAuthorName, GIT_AUTHOR_EMAIL: settings.commitAuthorEmail,
      GIT_COMMITTER_NAME: settings.commitAuthorName, GIT_COMMITTER_EMAIL: settings.commitAuthorEmail }, stdio: ['pipe', 'pipe', 'pipe'] });
  git(['check-ref-format', '--branch', ref]);
  const observe = () => {
    const pull = openPull.parse(github(`repos/${repository}/pulls/${pr}`));
    if (pull.number !== pr || pull.head.ref !== ref || pull.head.repo.full_name !== repositoryAlias(repository)) {
      throw new VerbRefusal(`${owner}: PR identity changed; rerun deliver-queue after checking the candidate`);
    }
    return pull.head.sha;
  };
  const live = observe();
  const binding = { version: 1 as const, repository: repositoryStorageKey(repository), pr, head, base, ref };
  const directory = queueStatePath(root, settings);
  const matchesBinding = (record: z.infer<typeof queueBinding>) => record.repository === binding.repository
    && record.pr === pr && record.head === head && record.ref === ref;
  // Discover legacy base-keyed plans too; main moving never retires a saved candidate.
  const retained = existsSync(directory) ? readdirSync(directory).find(name => {
    if (!name.endsWith('.json')) return false;
    const record = queueBinding.safeParse(JSON.parse(readFileSync(join(directory, name), 'utf8')));
    return record.success && matchesBinding(record.data);
  }) : undefined;
  const path = join(directory, retained ?? createHash('sha256').update(JSON.stringify(binding)).digest('hex') + '.json');
  const load = () => {
    const plan = queuePlan.parse(JSON.parse(readFileSync(path, 'utf8')));
    if (!matchesBinding(plan)) throw new VerbRefusal(`${owner}: retained merge plan identity changed; inspect ${path}`);
    return plan;
  };
  const saved = retained ? load() : null;
  git(['fetch', '--no-tags', '--no-write-fetch-head', `https://github.com/${repository}.git`, live, base, ...saved ? [saved.base] : []]);
  requireIgnoredStateDirectory(root, directory);
  createAbsentPlan(candidate, git, live, directory, path, binding);
  const plan = load();
  if (live !== head && live !== plan.merge) throw new VerbRefusal(`${owner}: PR head changed; inspect the retained merge plan and rerun deliver-queue`);
  if (git(['show', '-s', '--format=%P', plan.merge]).trim() !== `${head} ${plan.base}`
    || git(['show', '--remerge-diff', '--format=', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none', plan.merge]) !== '') throw new VerbRefusal(`${owner}: retained merge is not a proven clean base merge; inspect ${path}`);
  if (live !== plan.merge) git(['push', `--force-with-lease=refs/heads/${ref}:${head}`, `https://github.com/${repository}.git`, `${plan.merge}:refs/heads/${ref}`]);
  if (observe() !== plan.merge) throw new VerbRefusal(`${owner}: merge push readback uncertain; rerun deliver-queue to observe before retrying`);
  return plan.merge;
}

function createAbsentPlan(candidate: Candidate, git: (args: string[], input?: string) => string, live: string, directory: string, path: string,
  binding: { version: 1; repository: string; pr: number; head: string; base: string; ref: string }) {
  const { head, base, ref, owner, pr } = candidate;
  if (existsSync(path)) return;
  if (live !== head) throw new VerbRefusal(`${owner}: PR head changed before merge preparation; rerun deliver-queue against the current candidate`);
  let tree: string;
  try { tree = sha.parse(git(['merge-tree', '--write-tree', '--no-messages', head, base]).trim()); }
  catch (error) {
    if ((error as { status?: number }).status === 1) throw new VerbRefusal(`${owner}: merge conflict; git fetch origin; git switch ${ref}; git merge ${base}; resolve and publish task-impl before retrying deliver-queue`);
    throw error;
  }
  const merge = sha.parse(git(['commit-tree', tree, '-p', head, '-p', base], `Factory clean base merge for PR #${pr}\n`).trim());
  mkdirSync(directory, { recursive: true });
  const temporary = mkdtempSync(join(directory, 'prepare-'));
  try {
    const staged = join(temporary, 'plan.json');
    writeFileSync(staged, JSON.stringify({ ...binding, merge }), { mode: 0o600, flush: true });
    try { linkSync(staged, path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}
