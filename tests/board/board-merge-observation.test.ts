import { expect, it, vi } from 'vitest';
import { boardMergeObservations } from '../../src/board/board-merge-observation.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import * as api from '../../src/ci/ci-api.js';
import * as batch from '../../src/github/github-parallel-read.js';
import * as graphql from '../../src/github/github-graphql.js';
import { mergeResultTitle } from '../../src/ci/ci-merge-result.js';

function scenario() {
  const settings = configuration().projects.example.githubReadiness!;
  const native = nativeCiEvidence(), merge = 'c'.repeat(40);
  const run = { ...native.run!, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base) as string | undefined };
  const jobs = native.jobs.map(job => ({ ...job, steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', merge, head, base, false)}`, status: 'completed', conclusion: 'success' }] }));
  const collection = { total_count: jobs.length, jobs };
  const runs = [run];
  const commit = { oid: merge, parents: { nodes: [{ oid: base }, { oid: head }] } };
  const read = vi.spyOn(api, 'ciApi').mockImplementation(endpoint => endpoint.includes('/runs?') ? { workflow_runs: runs } : collection);
  vi.spyOn(batch, 'parallelGithubReads').mockImplementation(paths => paths.map(() => collection));
  const query = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository: { [`m${merge}`]: commit } });
  const observe = () => new Map(boardMergeObservations(settings, [{ number: 17, head: { sha: head } }, { number: 18, head: { sha: head } }]));
  return { settings, run, runs, collection, jobs, commit, read, query, observe, merge };
}

it('shares recent discovery and merge parent verification across the board', () => {
  const f = scenario();
  f.runs.push({ ...f.run, id: 41 }, { ...f.run, id: 44, conclusion: 'failure' }, { ...f.run, event: 'push' });
  try {
    const result = f.observe();
    expect(result.get(`${head}:17`)).toMatchObject({ status: 'success', tested_sha: f.merge, base_sha: base });
    expect(result.get(`${head}:18`)).toMatchObject({ status: 'unavailable', reason: 'recent_board_observation_only_use_ci_status' });
    expect(f.read.mock.calls.filter(([url]) => url.includes('/runs?'))).toHaveLength(1);
    expect(batch.parallelGithubReads).toHaveBeenCalledWith([expect.stringContaining('/jobs?')]);
    expect(f.query).toHaveBeenCalledOnce();
    expect(f.read.mock.calls.some(([url]) => url.includes('/pulls/'))).toBe(false);
  } finally { vi.restoreAllMocks(); }
});

it('keeps absent configuration and unrelated recent runs unknown without exhaustive discovery', () => {
  const f = scenario();
  f.runs.splice(0, 1, { ...f.run, path: 'other' }, { ...f.run, display_title: undefined });
  try {
    expect(f.observe().get(`${head}:17`)!.status).toBe('unavailable');
    expect(f.query).not.toHaveBeenCalled();
    expect(boardMergeObservations({ ...f.settings, ciSource: undefined }, [{ number: 17, head: { sha: head } }])[0][1].reason).toBe('unconfigured');
  } finally { vi.restoreAllMocks(); }
});

it('refuses incomplete jobs, changed identities and unverified merge parents', () => {
  const corruptions = [
    (f: ReturnType<typeof scenario>) => { f.collection.total_count++; },
    (f: ReturnType<typeof scenario>) => { f.jobs[0].run_id++; },
    (f: ReturnType<typeof scenario>) => { f.jobs[0].run_attempt++; },
    (f: ReturnType<typeof scenario>) => { f.jobs[0].head_sha = base; },
    (f: ReturnType<typeof scenario>) => { f.run.head_sha = base; f.jobs[0].head_sha = base; f.commit.parents.nodes[0].oid = 'd'.repeat(40); },
    (f: ReturnType<typeof scenario>) => { f.run.head_sha = 'd'.repeat(40); f.jobs[0].head_sha = f.run.head_sha; },
    (f: ReturnType<typeof scenario>) => { f.run.display_title = mergeResultTitle('17', f.merge, head, base, false); f.jobs[0].steps = undefined as never; f.commit.oid = base; },
    (f: ReturnType<typeof scenario>) => { f.jobs[0].steps[0].name = 'unrelated'; },
    (f: ReturnType<typeof scenario>) => { f.jobs[0].steps[0].name = mergeResultTitle('18', f.merge, head, base, false); },
    (f: ReturnType<typeof scenario>) => { f.jobs[0].steps[0].name = mergeResultTitle('17', f.merge, base, base, false); },
    (f: ReturnType<typeof scenario>) => { f.query.mockReturnValue({ repository: { [`m${f.merge}`]: null } }); },
    (f: ReturnType<typeof scenario>) => { f.commit.parents.nodes.pop(); },
    (f: ReturnType<typeof scenario>) => { f.commit.parents.nodes[1].oid = base; },
  ];
  for (const corrupt of corruptions) {
    const f = scenario();
    try { corrupt(f); expect(f.observe().get(`${head}:17`)!.status).toBe('unavailable'); }
    finally { vi.restoreAllMocks(); }
  }
});
