import type { execFileSync } from 'node:child_process';
import { expect, vi, type MockedFunction } from 'vitest';
import { mergeCheckSteps } from '../ci-evidence.js';
import { assign, configured, data, decide, review, verbState } from '../task-verb-fixture.js';
import * as api from '../../../src/ci/api.js';
import * as commits from '../github-commit-response.js';
import { mergeResultTitle } from '../../../src/ci/merge-result.js';

export function wireMergeCandidate(f: typeof verbState.f, execute: MockedFunction<typeof execFileSync>, short = false, peer?: { base: string; merge: string; actual: string; state: typeof f.state }) {
  const pr = String(f.pull.number);
  const merge = peer?.merge ?? 'c'.repeat(40), actual = peer?.actual ?? 'e'.repeat(40), base = peer?.base ?? data.previousSha;
  f.pull.base.sha = base;
  f.pull.merge_commit_sha = merge;
  f.ciSpy.mockRestore();
  const native = data.nativeCiEvidence();
  const observed = { ...native.run, head_sha: f.pull.head.sha, event: 'workflow_dispatch', display_title: mergeResultTitle(pr, merge, f.pull.head.sha, base, short) };
  let replacement: { base: string; merge: string; run: typeof observed } | undefined;
  const refresh = (nextBase: string, nextMerge: string, id: number) => {
    replacement = { base: nextBase, merge: nextMerge, run: { ...observed, id,
      display_title: mergeResultTitle(pr, nextMerge, f.pull.head.sha, nextBase, false) } };
    f.pull.merge_commit_sha = nextMerge;
  };
  const parent = (sha: string) => {
    if (sha === replacement?.merge) return replacement.base;
    return peer ? base : f.pull.base.sha;
  };
  const knownMerge = (sha: string) => sha === merge || sha === replacement?.merge;
  const runs = () => replacement ? [replacement.run, observed] : [observed];
  vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint === 'repos/maddevsio/i247') return { default_branch: 'main' };
    if (endpoint.endsWith(`/commits/${f.pull.head.sha}`)) return { commit: { committer: { date: observed.created_at } } };
    if (endpoint.includes('/matching-refs/')) return [];
    if (endpoint.endsWith('/pulls/' + pr)) return f.pull;
    if (endpoint.includes('/branches/')) return { commit: { sha: f.pull.base.sha } };
    const sha = endpoint.split('/').at(-1)!;
    if (endpoint.includes('/commits/') && knownMerge(sha)) return { sha, parents: [{ sha: parent(sha) }, { sha: f.pull.head.sha }] };
    if (endpoint.includes('/runs?')) return { total_count: runs().length, workflow_runs: runs() };
    const direct = runs().find(run => endpoint.endsWith('/runs/' + run.id));
    if (direct) return direct;
    const selected = runs().find(run => endpoint.includes('/runs/' + run.id + '/')) ?? observed;
    const fresh = selected === replacement?.run ? replacement : undefined;
    return { total_count: 1, jobs: native.jobs.map(job => ({ ...job, run_id: selected.id, head_sha: f.pull.head.sha, steps: [{ name: `Verify candidate identity · ${mergeResultTitle(pr, fresh?.merge ?? merge, f.pull.head.sha, fresh?.base ?? base, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] })) };
  });
  const transport = execute.getMockImplementation()!;
  execute.mockImplementation((...args) => {
    const endpoint = String(args[1]?.[1]);
    if (endpoint.includes('/compare/')) return JSON.stringify({ behind_by: 3 });
    if (endpoint.endsWith('/branches/main')) return JSON.stringify({ commit: { sha: f.pull.base.sha } });
    const sha = endpoint.split('/').at(-1)!;
    if (endpoint.includes('/commits/') && knownMerge(sha)) return JSON.stringify(commits.githubCommitResponse(sha, [parent(sha), f.pull.head.sha], base));
    if (endpoint.endsWith(`/commits/${actual}`)) return JSON.stringify(commits.githubCommitResponse(actual, [f.pull.base.sha], base));
    if (args[1]?.[0] === 'pr') {
      expect((peer?.state ?? f.state)().deliveryVerification).toMatchObject({ status: 'pending', expectedBase: f.pull.base.sha, testedMerge: replacement?.merge ?? merge });
      f.pull.merge_commit_sha = actual;
    }
    return transport(...args);
  });
  return { f, observed, merge, actual, refresh, before: (peer?.state ?? f.state)(), head: f.pull.head.sha };
}

export function mergeResultCandidate(execute: MockedFunction<typeof execFileSync>, short = false) {
  const f = verbState.f;
  const role = f.config.roles.coordinator;
  role.permissions = [...new Set([...role.permissions, 'delivery.execute' as const])];
  const state = f.state();
  state.assignment!.scope = ['SCOPE', 'REVIEW', 'ACCEPTANCE'];
  f.setState(state);
  const settings = configured();
  settings.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'Merge CI', source: 'ci', next: 'Run merge CI', requiredForDelivery: true });
  assign(); review(); assign('acceptor'); decide(); assign('business'); decide('business');
  f.pull.draft = false;
  f.config.delivery = { ...f.config.delivery, freshness: 'merge-result' };
  settings.delivery = { freshness: 'merge-result' };
  return wireMergeCandidate(f, execute, short);
}
