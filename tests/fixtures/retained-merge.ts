import { vi } from 'vitest';
import * as api from '../../src/ci/api.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import type { CiJob, CiRun } from '../../src/ci/evidence.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from './fixture.js';
import { mergeCheckSteps } from './ci-evidence.js';

export const merge = 'c'.repeat(40), moved = 'd'.repeat(40);
export function retainedMergeFixture() {
  const config = configuration();
  config.githubReadiness!.delivery = { freshness: 'merge-result' };
  const native = nativeCiEvidence();
  const run: CiRun = { ...native.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base) as string | undefined };
  const runs = [run];
  const jobs: CiJob[] = native.jobs.map(job => ({ ...job, steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', merge, head, base, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] }));
  const pull = { state: 'open', mergeable: true, head: { sha: head }, base: { ref: 'main', sha: base, repo: { default_branch: 'main' } }, merge_commit_sha: merge };
  const branch = { commit: { sha: moved } };
  const commit = { sha: merge, parents: [{ sha: base }, { sha: head }] };
  const singles = new Map<string, unknown>([[`/commits/${head}`, { commit: { committer: { date: run.created_at } } }], ['/pulls/17', pull], ['/branches/main', branch], [`/commits/${merge}`, commit], ['/runs/42', run]]);
  const read = vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint === 'repos/maddevsio/i247') return { default_branch: 'main' };
    for (const [suffix, value] of singles) if (endpoint.endsWith(suffix)) return value;
    if (endpoint.includes('/matching-refs/')) return [];
    if (endpoint.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (endpoint.includes('/jobs?')) return { total_count: jobs.length, jobs };
    throw new Error(endpoint);
  });
  const request = { project: 'example', sha: head, pr: '17', allowPreviousBase: true };
  return { config, run, runs, jobs, pull, branch, commit, read, request, observe: () => ciSnapshot(config, request) };
}
