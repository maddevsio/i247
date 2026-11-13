import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/ci-api.js';
import { ciSnapshot } from '../../src/ci/ci.js';
import { mergeResultTitle, observeMergeResult } from '../../src/ci/ci-merge-result.js';
import { runIdentityRefusal } from '../../src/ci/ci-run-verdict.js';
import { requestSchema } from '../../src/ci/ci-evidence.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';

const merge = 'c'.repeat(40);
function fixture() {
  const config = configuration();
  config.projects.example.delivery = { freshness: 'merge-result' };
  config.projects.example.githubReadiness!.delivery = config.projects.example.delivery;
  const pull = { state: 'open', mergeable: true as boolean | null, head: { sha: head }, base: { sha: base, ref: 'main' }, merge_commit_sha: merge as string | null };
  const commit = { sha: merge, parents: [{ sha: base }, { sha: head }] };
  const native = nativeCiEvidence();
  const run = { ...native.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base) };
  const runs = [run];
  const branch = { commit: { sha: base } };
  vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint.endsWith('/pulls/17')) return pull;
    if (endpoint.endsWith('/branches/main')) return branch;
    if (endpoint.endsWith(`/commits/${merge}`)) return commit;
    if (endpoint.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (endpoint.endsWith('/runs/42')) return run;
    if (endpoint.endsWith('/attempts/1/jobs?per_page=100')) return { total_count: 1, jobs: native.jobs };
    throw new Error(`Unexpected boundary ${endpoint}`);
  });
  const observe = (run?: string) => ciSnapshot(config, { project: 'example', sha: head, pr: '17', run });
  return { config, pull, commit, run, runs, branch, observe };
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
  f.pull.base.sha = f.branch.commit.sha;
  f.commit.parents[0].sha = f.branch.commit.sha;
  expect(f.observe()).toMatchObject({ status: 'no-run', base_sha: f.branch.commit.sha });
  f.run.display_title = mergeResultTitle('17', merge, head, f.branch.commit.sha);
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
  expect(observeMergeResult('repos/maddevsio/i247', requestSchema.parse({ sha: head, pr: '17', mode: 'merge-result' }))).toBeNull();
});

it('rejects a pinned old run and ignores unrelated head runs for discovery', () => {
  const f = fixture();
  f.run.display_title = 'old head CI';
  expect(f.observe('42')).toMatchObject({ status: 'stale', reason: 'merge_result_identity_mismatch' });
  expect(f.observe().status).toBe('no-run');
  f.run.display_title = mergeResultTitle('17', merge, head, base);
  f.run.event = 'push';
  expect(f.observe('42').status).toBe('stale');
});

it('requires PR context and refuses merge runs without a base binding', () => {
  expect(() => requestSchema.parse({ sha: head, mode: 'merge-result' })).toThrow('merge-result requires PR');
  const input = requestSchema.parse({ sha: head, mode: 'merge-result', pr: '17' });
  const run = { ...nativeCiEvidence().run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base) };
  expect(runIdentityRefusal(run, '42', merge, 'check.yml', input)).toBe('merge_result_identity_mismatch');
});
