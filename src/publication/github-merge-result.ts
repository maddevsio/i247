import { resolve } from 'node:path';
import { z } from 'zod';
import { github } from '../pr/observation.js';
import { sha } from '../ci/evidence.js';
import { mergeResultRef, prepareMergeResult, type MergePair } from '../delivery/merge-result.js';
import { githubExec } from '../github/process.js';
import type { FactoryConfig } from '../config/config.js';
import { VerbRefusal } from '../model/verb-refusal.js';

const artifactPullSchema = z.object({ state: z.enum(['open', 'closed']), head: z.object({ sha }), base: z.object({ ref: z.string() }) });
const artifactBaseSchema = z.object({ commit: z.object({ sha }) });

const artifact = z.object({ ref: z.string(), object: z.object({ sha }) });
const mergeArtifactsSchema = z.array(artifact);

export function githubMergeArtifacts(repository: string, read = github) {
  return mergeArtifactsSchema.parse(read(`repos/${repository}/git/matching-refs/i247/merge-result/`));
}

/** Immutable ref publication has a readback; a failed call may still have executed. */
export function publishGithubMerge(config: FactoryConfig, pair: MergePair, beforeWrite?: () => void) {

  const project = config;
  const repository = project.githubReadiness!.repository;
  const ref = mergeResultRef(pair);
  const retained = githubMergeArtifacts(repository).find(item => item.ref === ref);
  return prepareMergeResult(pair, { root: project.root, remote: `https://github.com/${repository}.git`, directory: resolve(project.root, project.delivery.queue.stateDirectory), timeout: project.delivery.queue.gitTimeoutMs }, (target, merge) => {
    if (retained && retained.object.sha !== merge) throw new VerbRefusal('Merge-result ref collision; reconcile full parents and tree before retrying');
    if (!retained) {
      beforeWrite?.();
      pushMergeResult(repository, target, merge, project);
    }
    if (githubMergeArtifacts(repository).find(item => item.ref === target)?.object.sha !== merge) throw new VerbRefusal('Merge-result push readback uncertain; explicitly retry ci-dispatch');
  });
}

function pushMergeResult(repository: string, ref: string, merge: string, project: FactoryConfig) {
  try {
    githubExec('git', ['push', `--force-with-lease=${ref}:`, `https://github.com/${repository}.git`, `${merge}:${ref}`],
      { cwd: project.root, encoding: 'utf8', timeout: project.delivery.queue.gitTimeoutMs });
  } catch (error) {
    const stderr = String((error as { stderr?: unknown })?.stderr ?? '');
    const remoteFailure = /\b(?:HTTP(?:\/[\d.]+)? +5\d{2}|returned error: 5\d{2}|Internal Server Error)\b/i.exec(stderr);
    if (!remoteFailure) throw error;
    throw new VerbRefusal(`Merge-result push to ${repository} failed for ${ref} (${remoteFailure[0]}). Outcome uncertain. Rerun the same command to reobserve the ref.`);
  }
}

/** Only obsolete, fully named factory pairs are retired; lease against the observed object. */
export function cleanupGithubMerges(repository: string, keep?: MergePair, onlyPr?: number, beforeWrite?: () => void, cwd?: string) {
  for (const item of githubMergeArtifacts(repository)) {
    if (onlyPr !== undefined && !item.ref.startsWith(`refs/i247/merge-result/pr-${onlyPr}/`)) continue;
    const match = /^refs\/i247\/merge-result\/pr-([1-9][0-9]*)\/[a-f0-9]{12}\/[a-f0-9]{12}$/.exec(item.ref);
    if (!match) throw new VerbRefusal('Invalid factory merge-result ref; reconcile before cleanup');
    const pull = artifactPullSchema.parse(github(`repos/${repository}/pulls/${match[1]}`));
    if (pull.state === 'open') {
      if (onlyPr !== undefined) continue;
      const base = artifactBaseSchema.parse(github(`repos/${repository}/branches/${encodeURIComponent(pull.base.ref)}`));
      const current = mergeResultRef({ pr: Number(match[1]), head: pull.head.sha, base: base.commit.sha });
      if (item.ref === current || keep && item.ref === mergeResultRef(keep)) continue;
    }
    beforeWrite?.();
    try {
      githubExec('git', ['push', `--force-with-lease=${item.ref}:${item.object.sha}`, `https://github.com/${repository}.git`, `:${item.ref}`], { cwd, encoding: 'utf8', timeout: 30000 });
    } catch (error) {
      if (githubMergeArtifacts(repository).find(retained => retained.ref === item.ref)?.object.sha === item.object.sha) throw error;
      process.stderr.write(`NOTICE: merge-result cleanup skipped ${item.ref}: ref already gone or moved; continuing.\n`);
      continue;
    }
    if (githubMergeArtifacts(repository).some(retained => retained.ref === item.ref)) throw new VerbRefusal('Merge-result deletion readback uncertain; explicitly retry cleanup');
  }
}
