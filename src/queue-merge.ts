import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { FactoryConfig } from './config.js';
import { github } from './pr-observation.js';
import { VerbRefusal } from './verb-refusal.js';

type Settings = FactoryConfig['projects'][string]['deliveryQueue'];
type Candidate = { root: string; repository: string; pr: number; head: string; base: string; ref: string; owner: string; projectId: string; issue: number };
const sha = z.string().regex(/^[a-f0-9]{40}$/);

/** Prepare objects without a checkout, durably retain the candidate before its leased push. */
export function prepareQueueMerge(candidate: Candidate, settings: Settings) {
  const { root, repository, pr, head, base, ref, owner, projectId, issue } = candidate;
  sha.parse(head); sha.parse(base);
  const git = (args: string[], input?: string) => execFileSync('git', args, { cwd: root, encoding: 'utf8', input,
    timeout: settings.gitTimeoutMs, env: { ...process.env, GIT_AUTHOR_NAME: settings.commitAuthorName, GIT_AUTHOR_EMAIL: settings.commitAuthorEmail,
      GIT_COMMITTER_NAME: settings.commitAuthorName, GIT_COMMITTER_EMAIL: settings.commitAuthorEmail }, stdio: ['pipe', 'pipe', 'pipe'] });
  git(['check-ref-format', '--branch', ref]);
  const observe = () => z.object({ number: z.literal(pr), state: z.literal('open'), draft: z.literal(false), merged: z.literal(false),
    head: z.object({ sha, ref: z.literal(ref), repo: z.object({ full_name: z.literal(repository) }) }) }).parse(github(`repos/${repository}/pulls/${pr}`)).head.sha;
  const live = observe();
  const identity = { version: 1 as const, repository, pr, head, ref };
  const directory = resolve(root, settings.stateDirectory);
  const identitySchema = z.object({ version: z.literal(1), repository: z.literal(repository), pr: z.literal(pr), head: z.literal(head), ref: z.literal(ref) });
  const schema = identitySchema.extend({ base: sha, merge: sha }).strict();
  // Discover legacy base-keyed plans too; main moving never retires a saved candidate.
  const retained = existsSync(directory) ? readdirSync(directory).filter(name => name.endsWith('.json')).map(name => {
    const path = join(directory, name);
    return { path, data: JSON.parse(readFileSync(path, 'utf8')) as unknown };
  }).filter(record => identitySchema.safeParse(record.data).success) : [];
  const next = `make -s task-status PROJECT=${projectId} ISSUE=${issue}`;
  if (retained.length > 1) throw new VerbRefusal(`${owner}: multiple retained plans for PR #${pr}; ${next}; reconcile the plans before retrying`);
  const path = retained[0]?.path ?? join(directory, createHash('sha256').update(JSON.stringify(identity)).digest('hex') + '.json');
  const load = () => schema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const saved = retained.length ? load() : null;
  git(['fetch', '--no-tags', '--no-write-fetch-head', `https://github.com/${repository}.git`, live, base, ...saved ? [saved.base] : []]);
  if (!existsSync(path)) {
    if (live !== head) throw new VerbRefusal(`${owner}: PR head changed before merge preparation; rerun deliver-queue against the current candidate`);
    let tree: string;
    try { tree = sha.parse(git(['merge-tree', '--write-tree', '--no-messages', head, base]).trim()); }
    catch (error) {
      if ((error as { status?: number }).status === 1) throw new VerbRefusal(`${owner}: merge conflict; git fetch origin; git switch ${ref}; git merge ${base}; resolve and publish task-result before retrying deliver-queue`);
      throw error;
    }
    const merge = sha.parse(git(['commit-tree', tree, '-p', head, '-p', base], `Factory clean base merge for PR #${pr}\n`).trim());
    mkdirSync(directory, { recursive: true });
    const temporary = mkdtempSync(join(directory, 'prepare-'));
    try {
      const staged = join(temporary, 'plan.json');
      writeFileSync(staged, JSON.stringify({ ...identity, base, merge }), { mode: 0o600, flush: true });
      try { linkSync(staged, path); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    } finally { rmSync(temporary, { recursive: true, force: true }); }
  }
  const plan = load();
  if (live !== head && live !== plan.merge) throw new VerbRefusal(`${owner}: PR head changed; inspect the retained merge plan and rerun deliver-queue`);
  if (git(['show', '-s', '--format=%P', plan.merge]).trim() !== `${head} ${plan.base}`
    || git(['show', '--remerge-diff', '--format=', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none', plan.merge]) !== '') throw new VerbRefusal(`${owner}: retained merge is not a proven clean base merge; inspect ${path}`);
  if (live !== plan.merge) {
    try { git(['push', `--force-with-lease=refs/heads/${ref}:${head}`, `https://github.com/${repository}.git`, `${plan.merge}:refs/heads/${ref}`]); }
    catch { throw new VerbRefusal(`${owner}: merge push rejected or uncertain for PR #${pr}; ${next}; reconcile the live head and retained plan before retrying deliver-queue`); }
  }
  if (observe() !== plan.merge) throw new VerbRefusal(`${owner}: merge push readback uncertain for PR #${pr}; ${next}; rerun deliver-queue to observe before retrying`);
  return plan.merge;
}
