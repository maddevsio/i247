import { retainedMergeFixture } from '../fixtures/retained-merge.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readFileSync } from 'node:fs';
import * as github from '../../src/github/process.js';
import * as priority from '../../src/ci/priority.js';
import * as throttle from '../../src/throttle/ci.js';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/api.js';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import { mergeResultTitle, observeMergeResult } from '../../src/ci/merge-result.js';
import { runIdentityRefusal } from '../../src/ci/run-verdict.js';
import { requestSchema, type CiJob, type CiRun } from '../../src/ci/evidence.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';

import { mergeCheckSteps } from '../fixtures/ci-evidence.js';

const merge = 'c'.repeat(40);
function fixture() {
  const config = configuration();
  config.delivery = { ...config.delivery, freshness: 'merge-result' };
  config.githubReadiness!.delivery = config.delivery;
  const pull = { state: 'open', mergeable: true as boolean | null, head: { sha: head }, base: { sha: base, ref: 'main' }, merge_commit_sha: merge as string | null };
  const commit = { sha: merge, parents: [{ sha: base }, { sha: head }] };
  const native = nativeCiEvidence();
  const run: CiRun = { ...native.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base, false) };
  const runs = [run];
  const branch = { commit: { sha: base } };
  const jobs: CiJob[] = native.jobs.map(job => ({ ...job, steps: mergeCheckSteps() }));
  vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint === 'repos/maddevsio/i247') return { default_branch: 'main' };
    if (endpoint.includes('/contents/.github/workflows/')) return { content: readFileSync('.github/workflows/check.yml').toString('base64') };
    if (endpoint.includes('/git/matching-refs/')) return [];
    if (endpoint.endsWith('/pulls/17')) return pull;
    if (['main', 'dev', 'trunk'].some(ref => endpoint.endsWith(`/branches/${ref}`))) return branch;
    if (endpoint.endsWith(`/commits/${merge}`)) return commit;
    if (endpoint.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (endpoint.endsWith('/runs/42')) return run;
    if (endpoint.endsWith('/attempts/1/jobs?per_page=100')) return { total_count: jobs.length, jobs };
    throw new Error(`Unexpected boundary ${endpoint}`);
  });
  const observe = (run?: string) => ciSnapshot(config, { project: 'example', sha: head, pr: '17', run });
  return { config, pull, commit, run, runs, branch, jobs, observe };
}
afterEach(() => vi.restoreAllMocks());

it('discovers exact merge/head/base CI while preserving the unchanged candidate head', () => {
  const f = fixture();
  expect(f.observe()).toMatchObject({ status: 'success', candidate_sha: head, tested_sha: merge, base_sha: base, identity: 'merge-result' });
  expect(f.observe('42').status).toBe('success');
  expect(f.pull.head.sha).toBe(head);
});

it('requires only fresh merge CI after base movement', () => {
  const f = fixture();
  f.branch.commit.sha = 'd'.repeat(40);
  expect(f.observe()).toMatchObject({ status: 'stale', tested_sha: null });
  f.commit.parents[0].sha = f.branch.commit.sha;
  expect(f.observe()).toMatchObject({ status: 'no-run', base_sha: f.branch.commit.sha });
  f.run.display_title = mergeResultTitle('17', merge, head, f.branch.commit.sha, false);
  expect(f.observe().status).toBe('success');
});

it.each(['closed', 'head', 'conflict', 'unknown', 'missing', 'commit', 'parents', 'base-parent', 'head-parent'])('refuses invalid %s merge identity', mode => {
  const f = fixture();
  if (mode === 'closed') f.pull.state = 'closed';
  if (mode === 'head') f.pull.head.sha = base;
  if (mode === 'conflict') f.pull.mergeable = false;
  if (mode === 'unknown') f.pull.mergeable = null;
  if (mode === 'missing') f.pull.merge_commit_sha = null;
  if (mode === 'commit') f.commit.sha = base;
  if (mode === 'parents') f.commit.parents.pop();
  if (mode === 'base-parent') f.commit.parents[0].sha = head;
  if (mode === 'head-parent') f.commit.parents[1].sha = base;
  const result = observeMergeResult('repos/maddevsio/i247', requestSchema.parse({ sha: head, pr: '17', mode: 'merge-result' }));
  if (mode === 'base-parent') expect(result).toMatchObject({ merge: null, base });
  else expect(result).toBeNull();
});

it('rejects a pinned old run and ignores unrelated head runs for discovery', () => {
  const f = fixture();
  f.run.display_title = 'old head CI';
  expect(f.observe('42')).toMatchObject({ status: 'stale', reason: 'merge_result_identity_mismatch' });
  expect(f.observe().status).toBe('no-run');
  f.run.display_title = mergeResultTitle('17', merge, head, base, false);
  f.run.event = 'push';
  expect(f.observe('42').status).toBe('stale');
});

it('requires PR context and refuses merge runs without a base binding', () => {
  expect(() => requestSchema.parse({ sha: head, mode: 'merge-result' })).toThrow('merge-result requires PR');
  const input = requestSchema.parse({ sha: head, mode: 'merge-result', pr: '17' });
  const run = { ...nativeCiEvidence().run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base, false) };
  expect(runIdentityRefusal(run, '42', merge, 'check.yml', input)).toBe('merge_result_identity_mismatch');
});

it('resolves a current factory merge by full parents while native PR metadata remains stale', () => {
  const f = fixture();
  const current = 'd'.repeat(40), generated = 'e'.repeat(40);
  f.branch.commit.sha = current;
  const boundary = vi.mocked(api.ciApi).getMockImplementation()!;
  let parents = [current, head];
  vi.mocked(api.ciApi).mockImplementation(endpoint => {
    if (endpoint.includes('/matching-refs/')) return [{ ref: 'refs/i247/merge-result/pr-99/bbbbbbbbbbbb/aaaaaaaaaaaa', object: { sha: merge } }, { ref: `refs/i247/merge-result/pr-17/${current.slice(0, 12)}/${head.slice(0, 12)}`, object: { sha: generated } }];
    if (endpoint.endsWith(`/commits/${generated}`)) return { sha: generated, parents: parents.map(sha => ({ sha })) };
    return boundary(endpoint);
  });
  f.run.display_title = mergeResultTitle('17', generated, head, current);
  f.jobs[0].steps = [{ name: `Verify candidate identity · ${mergeResultTitle('17', generated, head, current, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()];
  expect(f.observe()).toMatchObject({ status: 'success', base_sha: current, tested_sha: generated, candidate_sha: head });
  for (const invalid of [[base, head], [current, base], [current]]) {
    parents = invalid;
    expect(f.observe()).toMatchObject({ status: 'stale', reason: 'merge_result_unavailable' });
  }
});

it('names a stale native tuple distinctly and provides an explicit factory dispatch command', async () => {
  const f = fixture();
  f.branch.commit.sha = 'd'.repeat(40);
  const result = f.observe();
  const { ciNext } = await import('../../src/ci/ci.js');
  expect(result).toMatchObject({ status: 'stale', reason: 'merge_result_base_stale', base_sha: f.branch.commit.sha });
  expect(ciNext(result, 'feature', '17')).toMatchObject({ state: 'stale-merge-base', command: null, next: asymmetric.stringContaining('deliver refreshes base CI') });
});

it('keeps factory evidence stable if GitHub subsequently refreshes its native merge', () => {
  const f = fixture();
  const generated = 'e'.repeat(40);
  const boundary = vi.mocked(api.ciApi).getMockImplementation()!;
  vi.mocked(api.ciApi).mockImplementation(endpoint => {
    if (endpoint.includes('/matching-refs/')) return [{ ref: 'refs/i247/merge-result/pr-99/bbbbbbbbbbbb/aaaaaaaaaaaa', object: { sha: merge } }, { ref: `refs/i247/merge-result/pr-17/${base.slice(0, 12)}/${head.slice(0, 12)}`, object: { sha: generated } }];
    if (endpoint.endsWith(`/commits/${generated}`)) return { sha: generated, parents: [{ sha: base }, { sha: head }] };
    return boundary(endpoint);
  });
  f.run.display_title = mergeResultTitle('17', generated, head, base, false);
  expect(f.observe()).toMatchObject({ status: 'success', tested_sha: generated });
});


it('binds short titles to full dispatch inputs exposed by the native identity step', () => {
  const f = fixture();
  f.run.display_title = mergeResultTitle('17', merge, head, base);
  expect(f.run.display_title).toBe('PR #17 · merge ccccccc · head aaaaaaa · base bbbbbbb · Checks');
  const bind = (pr: string, m: string, h: string, b: string) => {
    f.jobs[0].steps = [{ name: `Verify candidate identity · ${mergeResultTitle(pr, m, h, b, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()];
  };
  bind('17', merge, head, base);
  expect(f.observe().status).toBe('success');
  for (const values of [['18', merge, head, base], ['17', merge.slice(0, 39) + 'd', head, base],
    ['17', merge, head.slice(0, 39) + 'd', base], ['17', merge, head, base.slice(0, 39) + 'd']]) {
    bind(values[0], values[1], values[2], values[3]);
    expect(f.observe('42')).toMatchObject({ status: 'stale', reason: 'merge_result_identity_mismatch' });
    expect(f.observe().status).toBe('no-run');
  }
  f.jobs[0].steps = undefined;
  expect(f.observe('42').status).toBe('stale');
  f.run.status = 'queued';
  f.jobs[0].status = 'queued';
  f.run.conclusion = null;
  expect(f.observe('42').status).toBe('pending');
  f.jobs[0].steps = [{ name: 'Checkout', status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()];
  expect(f.observe('42').status).toBe('pending');
  bind('17', merge.slice(0, 39) + 'd', head, base);
  expect(f.observe('42')).toMatchObject({ status: 'stale', reason: 'merge_result_identity_mismatch' });
  expect(f.observe().status).toBe('no-run');
  bind('17', merge, head, base);
  expect(f.observe('42').status).toBe('pending');
});

it.each(['cancelled', 'skipped', 'neutral', 'timed_out', 'action_required', 'stale'])('recovers a merge run terminated as %s before any identity step', conclusion => {
  const f = fixture();
  const { temp, request } = recoveryFixture(f);
  try {
    f.runs.length = 0;
    dispatchCi(f.config, 'example', 17, head, 'feature');
    expect(request).toHaveBeenCalledTimes(1);
    f.runs.push(f.run);
    f.run.display_title = mergeResultTitle('17', merge, head, base);
    f.run.conclusion = conclusion;
    f.jobs[0].conclusion = 'cancelled';
    f.jobs[0].steps = [];
    expect(f.observe().status).toBe('cancelled');
    f.jobs.length = 0;
    const cancelled = f.observe();
    expect(cancelled).toMatchObject({ status: 'cancelled', run: { id: 42 }, tested_sha: merge, base_sha: base });
    expect(f.observe('42').status).toBe('cancelled');
    expect(ciNext(cancelled, 'feature', '17')).toMatchObject({ state: 'cancelled', command: asymmetric.stringContaining('ci-dispatch') });
    dispatchCi(f.config, 'example', 17, head, 'feature');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][1]).toEqual(expect.arrayContaining(['workflow', 'run', '--field', `expected_merge=${merge}`, '--field', `expected_base=${base}`]));
    dispatchCi(f.config, 'example', 17, head, 'feature');
    expect(request).toHaveBeenCalledTimes(2);
    f.jobs.push({ ...nativeCiEvidence().jobs[0], steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', merge, head, 'd'.repeat(40), false)}`, status: 'completed', conclusion: 'cancelled' }] });
    expect(f.observe('42')).toMatchObject({ status: 'stale', reason: 'merge_result_identity_mismatch' });
    f.jobs.length = 0;
    f.run.conclusion = 'failure';
    expect(f.observe('42').status).toBe('stale');
    f.run.conclusion = 'success';
    expect(f.observe('42').status).toBe('stale');
    f.run.conclusion = null;
    expect(f.observe('42').status).toBe('stale');
  } finally { vi.unstubAllEnvs(); temp.remove(); }
});

it('dispatches recovery for a cancelled main candidate despite more than 100 historical main runs', () => {
  const f = fixture();
  const { temp, request } = recoveryFixture(f);
  f.run.head_branch = 'main';
  f.run.display_title = mergeResultTitle('17', merge, head, base);
  f.run.conclusion = 'cancelled';
  f.jobs.length = 0;
  const history = Array.from({ length: 101 }, (_, index) => ({ ...f.run, id: index + 100, created_at: '2020-01-01T00:00:00Z' }));
  const boundary = vi.mocked(api.ciApi).getMockImplementation()!;
  vi.mocked(api.ciApi).mockImplementation(endpoint => {
    if (endpoint.includes('/runs?branch=main')) {
      const since = new URLSearchParams(endpoint.split('?')[1]).get('created')!;
      expect(since).toBe('>=' + f.run.created_at);
      const runs = [...history, f.run].filter(run => run.created_at >= since.slice(2));
      return { total_count: runs.length, workflow_runs: runs };
    }
    return boundary(endpoint);
  });
  try {
    const cancelled = f.observe('42');
    expect(cancelled).toMatchObject({ status: 'cancelled', reason: 'cancellation_cause_unknown' });
    dispatchCi(f.config, 'example', 17, head, 'feature', cancelled);
    dispatchCi(f.config, 'example', 17, head, 'feature', cancelled);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]).toEqual(expect.arrayContaining(['workflow', 'run', '--field', `expected_merge=${merge}`, '--field', `expected_base=${base}`]));
  } finally { vi.unstubAllEnvs(); temp.remove(); }
});

function recoveryFixture(f: ReturnType<typeof fixture>) {
  const temp = temporaryDirectory('cancelled-merge-ci-');
  f.config.root = temp.path;
  vi.stubEnv('XDG_CACHE_HOME', temp.path);
  vi.spyOn(priority, 'admitCiDispatch').mockReturnValue(false);
  vi.spyOn(throttle, 'admitThrottleCi').mockImplementation(() => {});
  const request = vi.spyOn(github, 'githubExec').mockReturnValue('');
  return { temp, request };
}

it('rejects a different PR base and requires dev CI for the named branch and live tuple', () => {
  const f = fixture();
  f.config.githubReadiness!.delivery!.targetBranch = 'dev';
  expect(f.observe).toThrow('expected dev, actual main');
  f.pull.base.ref = 'dev';
  f.run.head_sha = base;
  f.run.head_branch = 'main';
  expect(f.observe().status).toBe('no-run');
  f.run.head_branch = 'dev';
  for (const job of f.jobs) job.head_sha = base;
  expect(f.observe()).toMatchObject({ status: 'success', base_ref: 'dev' });
  f.branch.commit.sha = 'd'.repeat(40);
  expect(f.observe()).toMatchObject({ status: 'stale', base_ref: 'dev', base_sha: f.branch.commit.sha });
});

it.each([undefined, ':default'])('uses the currently configured non-main default for %s', target => {
  const f = fixture();
  f.config.githubReadiness!.delivery!.targetBranch = target;
  const boundary = vi.mocked(api.ciApi).getMockImplementation()!;
  f.pull.base.ref = 'trunk';
  vi.mocked(api.ciApi).mockImplementation(endpoint => endpoint === 'repos/maddevsio/i247' ? { default_branch: 'trunk' } : boundary(endpoint));
  const snapshot = f.observe();
  expect(snapshot.status).toBe('success');
  expect(snapshot.base_ref).toBe('trunk');
});

it('retains only runs from the named target while observing previous-base evidence', () => {
  const f = retainedMergeFixture();
  f.config.githubReadiness!.delivery!.targetBranch = 'dev';
  expect(f.observe).toThrow('expected dev, actual main');
  expect(() => ciSnapshot(f.config, { ...f.request, mode: 'head' })).toThrow('expected dev, actual main');
  f.pull.base.ref = 'dev';
  const request = { ...f.request, run: '42', merge: { merge, base } };
  expect(ciSnapshot(f.config, request).status).toBe('no-run');
  f.run.head_branch = 'dev';
  expect(ciSnapshot(f.config, request)).toMatchObject({ status: 'success', base_ref: 'dev' });
  const prior = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => endpoint.endsWith('/pulls/17') ? { head: f.pull.head } : prior(endpoint));
  expect(f.observe).toThrow('expected dev, actual unknown');
});

it.each([undefined, ':default'])('binds retained evidence to the live GitHub default for %s', target => {
  const f = retainedMergeFixture();
  f.config.githubReadiness!.delivery!.targetBranch = target;
  f.run.head_sha = base;
  f.run.head_branch = 'main';
  for (const job of f.jobs) job.head_sha = base;
  const pinned = { ...f.request, run: '42', merge: { merge, base } };
  expect(f.observe()).toMatchObject({ status: 'success', base_ref: 'main' });
  const read = f.read.getMockImplementation()!;
  f.pull.base.repo.default_branch = 'trunk';
  f.read.mockImplementation(endpoint => {
    if (endpoint === 'repos/maddevsio/i247') return f.pull.base.repo;
    return endpoint.endsWith('/branches/trunk') ? f.branch : read(endpoint);
  });
  expect(f.observe).toThrow('expected trunk, actual main');
  expect(() => ciSnapshot(f.config, pinned)).toThrow('expected trunk, actual main');
  f.pull.base.ref = 'trunk';
  expect(ciSnapshot(f.config, pinned).status).toBe('no-run');
  expect(f.observe().status).toBe('stale');
  f.run.head_branch = 'trunk';
  expect(ciSnapshot(f.config, pinned)).toMatchObject({ status: 'success', base_ref: 'trunk', base_sha: base, tested_sha: merge });
  expect(f.observe()).toMatchObject({ status: 'success', base_ref: 'trunk' });
});
