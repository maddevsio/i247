import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/api.js';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import { dispatchCi } from '../../src/ci/queue-ci.js';
import { configuration, candidateSha as head, previousSha as base, nativeCiEvidence } from '../fixtures/fixture.js';

function fixture(strategy: 'head-contains-base' | 'merge-result' = 'head-contains-base') {
  const config = configuration();
  config.githubReadiness!.delivery = { freshness: strategy };
  const native = nativeCiEvidence();
  const pull = { state: 'open', head: { sha: head }, base: { ref: 'main', sha: base }, mergeable: true as boolean | null, merge_commit_sha: 'c'.repeat(40) };
  const run = { ...native.run, conclusion: 'cancelled' };
  const jobs = native.jobs.map(job => ({ ...job, conclusion: 'cancelled' }));
  const runs = [run];
  let behind = 1;
  const read = vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    if (endpoint.endsWith('/pulls/17')) return pull;
    if (endpoint.includes('/compare/')) return { behind_by: behind };
    if (endpoint.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (endpoint.endsWith('/runs/42')) return run;
    if (endpoint.includes('/jobs?')) return { total_count: jobs.length, jobs };
    throw new Error(endpoint);
  });
  const observe = () => ciSnapshot(config, { project: 'example', sha: head, pr: '17', run: '42', mode: 'head' });
  return { config, pull, run, runs, read, observe, current: () => { behind = 0; } };
}
afterEach(() => vi.restoreAllMocks());
function refused(f: ReturnType<typeof fixture>, result: ReturnType<typeof ciSnapshot>, reason: string) {
  expect(() => dispatchCi(f.config, 'example', 17, head, 'feature', result)).toThrow(reason);
}

function dispatchGuidance(result: ReturnType<typeof ciSnapshot>, state: 'needs-ci' | 'cancelled') {
  const guidance = ciNext(result, 'feature', '17');
  expect(guidance.state).toBe(state);
  expect(guidance.command).toContain('ci-dispatch');
  return guidance;
}

it('preserves the legacy stale observation without a main-merge admission refusal', () => {
  const f = fixture();
  const result = f.observe();
  expect(result).toMatchObject({ status: 'stale', reason: 'head_behind_main' });
  const guidance = dispatchGuidance(result, 'needs-ci');
  expect(JSON.stringify(guidance)).not.toContain('git merge');
  expect(dispatchCi(f.config, 'example', 17, head, 'feature', result)).toBe(result);
  f.current();
  expect(f.observe()).toMatchObject({ status: 'cancelled', reason: 'cancellation_cause_unknown' });
});

it('keeps clean behind heads eligible for merge-result CI and explains unknown cancellation', () => {
  const f = fixture('merge-result');
  const result = f.observe();
  expect(result).toMatchObject({ status: 'cancelled', reason: 'cancellation_cause_unknown' });
  const guidance = dispatchGuidance(result, 'cancelled');
  expect(guidance.next).toContain('cause unknown');
  expect(f.read.mock.calls.some(([endpoint]) => endpoint.includes('/compare/'))).toBe(false);
});

it('identifies newer runs on the same ref without retrying a displaced SHA', () => {
  const f = fixture();
  f.current();
  f.runs.push({ ...f.run, id: 43, head_sha: base });
  const result = f.observe();
  expect(result).toMatchObject({ status: 'stale', reason: 'superseded_by_newer_run', superseding_run: { id: 43 } });
  const guidance = ciNext(result, 'feature', '17');
  expect(guidance).toMatchObject({ state: 'superseded', command: null });
  expect(guidance.inspect).toContain('43');
  expect(dispatchCi(f.config, 'example', 17, head, 'feature', result)).toBe(result);
});

it('fails closed on incomplete cancellation discovery and changed heads', () => {
  const f = fixture();
  f.current();
  f.read.mockImplementationOnce(() => f.pull).mockImplementationOnce(() => f.run)
    .mockImplementationOnce(() => ({ total_count: 1, jobs: nativeCiEvidence().jobs.map(job => ({ ...job, conclusion: 'cancelled' })) }))
    .mockImplementationOnce(() => f.pull).mockImplementationOnce(() => ({ behind_by: 0 }))
    .mockImplementationOnce(() => ({ total_count: 2, workflow_runs: [] }));
  expect(f.observe()).toMatchObject({ status: 'unavailable', reason: 'incomplete_runs' });
  f.pull.head.sha = base;
  const result = f.observe();
  expect(ciNext(result, 'feature', '17')).toMatchObject({ state: 'stale-head', command: null });
  refused(f, result, 'live PR head');
});

it.each([false, null])('distinguishes conflict from unknown merge generation (%s)', mergeable => {
  const f = fixture('merge-result');
  f.pull.mergeable = mergeable;
  const result = ciSnapshot(f.config, { project: 'example', sha: head, pr: '17' });
  expect(result).toMatchObject({ status: 'stale', reason: mergeable === false ? 'pr_conflicts' : 'merge_result_unavailable' });
  if (mergeable === false) refused(f, result, 'resolve the actual PR conflicts');
});

it('uses the configured local gate in failure, missing-run and integration guidance', () => {
  const f = fixture();
  f.config.ci.localCheck = 'quick';
  const behind = f.observe();
  expect(ciNext({ ...behind, reason: 'pr_conflicts' }, 'feature', '17').next).toMatch(/dispatch once.*green exact-SHA CI.*task-impl.*narrow independent re-check/);
  const conflicts = ciNext({ ...behind, reason: 'pr_conflicts' }, 'feature', '17');
  expect(conflicts).toMatchObject({ command: 'git fetch origin && git merge origin/main' });
  expect(conflicts.next).toContain('make quick locally');
  expect(ciNext({ ...behind, status: 'failure', reason: 'unsuccessful_conclusion' }, 'feature', '17').next).toContain('make quick locally');
  expect(ciNext({ ...behind, status: 'no-run', reason: 'no_matching_run' }, 'feature', '17').next).toContain('make quick locally');
});

it('does not attribute unrelated workflow, event or branch runs to cancellation', () => {
  const f = fixture('merge-result');
  f.runs.push({ ...f.run, id: 44, head_branch: 'other' }, { ...f.run, id: 45, path: '.github/workflows/other.yml' },
    { ...f.run, id: 46, event: 'pull_request' });
  expect(f.observe().reason).toBe('cancellation_cause_unknown');
  const boundary = f.read.getMockImplementation()!;
  const unrelated = Array.from({ length: 100 }, (_, index) => ({ ...f.run, id: 100 + index, event: 'pull_request' }));
  f.read.mockImplementation(endpoint => endpoint.includes('/runs?')
    ? { total_count: 102, workflow_runs: endpoint.endsWith('page=2') ? [{ ...f.run, id: 43 }, { ...f.run, id: 47 }] : unrelated }
    : boundary(endpoint));
  expect(f.observe()).toMatchObject({ superseding_run: { id: 47 } });
});

it('detects a head change during ancestry observation and preserves unavailable boundaries', () => {
  const f = fixture();
  f.read.mockImplementationOnce(() => f.pull).mockImplementationOnce(() => f.run)
    .mockImplementationOnce(() => ({ total_count: 1, jobs: nativeCiEvidence().jobs.map(job => ({ ...job, conclusion: 'cancelled' })) }))
    .mockImplementationOnce(() => ({ ...f.pull, head: { sha: base } }));
  expect(f.observe()).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
  f.read.mockImplementationOnce(() => f.pull).mockImplementationOnce(() => { throw new Error('network'); });
  expect(f.observe().status).toBe('unavailable');
});

it('uses localCheck in reduced readiness observations and tolerates older evidence', () => {
  const f = fixture();
  const contract = { ...f.config.githubReadiness!, localCheck: 'quick' as const };
  f.read.mockReturnValueOnce({ total_count: 0, workflow_runs: [] }).mockReturnValueOnce({ total_count: 0, workflow_runs: [] });
  const observed = ciSnapshot(contract, { sha: head });
  expect(ciNext(observed, 'feature', '17').next).toContain('make quick locally');
  const legacy = { ...nativeCiEvidence(), status: 'stale' as const, reason: 'superseded_by_newer_run' };
  expect(ciNext(legacy, 'feature', '17')).toMatchObject({ state: 'superseded', inspect: null });
  expect(ciNext({ ...legacy, reason: 'pr_conflicts' }, 'feature', '17').next).toContain('make check locally');
  expect(ciNext({ ...legacy, status: 'no-run', reason: 'no_matching_run' }, 'feature', '17').next).toContain('make check locally');
});

it.each([1, 10, null])('bounds cancellation discovery and retains supersession proven on page %s at the search cap', hitPage => {
  const f = fixture('merge-result');
  f.run.head_branch = 'main';
  const boundary = f.read.getMockImplementation()!;
  const pages: number[] = [];
  f.read.mockImplementation(endpoint => {
    if (!endpoint.includes('/runs?')) return boundary(endpoint);
    const page = Number(new URLSearchParams(endpoint.split('?')[1]).get('page') ?? 1);
    pages.push(page);
    const runs = page > 10 ? [] : Array.from({ length: 100 }, (_, index) => ({ ...f.run, id: page * 100 + index, event: 'pull_request' }));
    if (page === hitPage) runs[0] = { ...f.run, id: 43 };
    return { total_count: 1001, workflow_runs: runs };
  });
  expect(f.observe()).toMatchObject(hitPage === null
    ? { status: 'unavailable', reason: 'incomplete_runs' }
    : { status: 'stale', reason: 'superseded_by_newer_run', superseding_run: { id: 43 } });
  expect(pages).toEqual(Array.from({ length: hitPage ?? 10 }, (_, index) => index + 1));
});

it('reports zero jobs and a discovery timeout as unresolved without dispatch advice', () => {
  const evidence = { ...nativeCiEvidence(), status: 'pending' as const, reason: 'not_terminal', run: { ...nativeCiEvidence().run, status: 'queued' }, jobs: [] };
  const waiting = ciNext(evidence, 'feature', '17');
  expect(waiting).toMatchObject({ state: 'wait', command: null });
  expect([waiting.next.includes('zero jobs'), waiting.next.includes('Do not re-dispatch'), waiting.next.includes('i247 ci-status --sha')]).toEqual([true, true, true]);
  const timedOut = ciNext({ ...evidence, status: 'unavailable', reason: 'wait_timeout' }, 'feature', '17');
  expect(timedOut).toMatchObject({ state: 'unresolved', command: null });
  expect([timedOut.next.includes('does not prove a failed or successful dispatch'), timedOut.next.includes('original dispatch receipt and identity'),
    timedOut.next.includes('Observe again with')]).toEqual([true, true, true]);
  expect(JSON.stringify(timedOut)).not.toContain('ci-dispatch');
});

it('labels an unobserved pending run as unknown rather than inferring identity', () => {
  const evidence = { ...nativeCiEvidence(), status: 'pending' as const, reason: 'not_terminal', run: null, jobs: [] };
  expect(ciNext(evidence, 'feature', '17').next).toContain('Run unknown has zero jobs');
});
