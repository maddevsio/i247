import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import type { CiRun, CiJob } from '../../src/ci/evidence.js';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from '../../src/ci/api.js';
import { ciSnapshot, ciNext } from '../../src/ci/ci.js';
import { waitForCi } from '../../src/ci/wait.js';
import { mergeResultTitle } from '../../src/ci/merge-result.js';
import { configuration, nativeCiEvidence, candidateSha as head, previousSha as base } from '../fixtures/fixture.js';
import { dispatchCliCi, showCliCi } from '../../src/cli/ci.js';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import * as configFile from '../../src/config/file.js';
import * as occupancy from '../../src/ci/occupancy.js';
import { shellCommands } from '../../src/documentation/shell.js';
import { readFileSync } from 'node:fs';
import * as queue from '../../src/ci/queue-ci.js';

import { mergeCheckSteps } from '../fixtures/ci-evidence.js';

const merge = 'c'.repeat(40), moved = 'd'.repeat(40);
function fixture() {
  const config = configuration();
  config.githubReadiness!.delivery = { freshness: 'merge-result' };
  const native = nativeCiEvidence();
  const run: CiRun = { ...native.run, event: 'workflow_dispatch', display_title: mergeResultTitle('17', merge, head, base) as string | undefined };
  const runs = [run];
  const jobs: CiJob[] = native.jobs.map(job => ({ ...job, steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', merge, head, base, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] }));
  const pull = { state: 'open', mergeable: true, head: { sha: head }, base: { ref: 'main', sha: base }, merge_commit_sha: merge };
  const branch = { commit: { sha: moved } };
  const commit = { sha: merge, parents: [{ sha: base }, { sha: head }] };
  const singles = new Map<string, unknown>([[`/commits/${head}`, { commit: { committer: { date: run.created_at } } }], ['/pulls/17', pull], ['/branches/main', branch], [`/commits/${merge}`, commit], ['/runs/42', run]]);
  const read = vi.spyOn(api, 'ciApi').mockImplementation(endpoint => {
    for (const [suffix, value] of singles) if (endpoint.endsWith(suffix)) return value;
    if (endpoint.includes('/matching-refs/')) return [];
    if (endpoint.includes('/runs?')) return { total_count: runs.length, workflow_runs: runs };
    if (endpoint.includes('/jobs?')) return { total_count: jobs.length, jobs };
    throw new Error(endpoint);
  });
  const request = { project: 'example', sha: head, pr: '17', allowPreviousBase: true };
  return { config, run, runs, jobs, pull, branch, commit, read, request, observe: () => ciSnapshot(config, request) };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('retains a full-tuple green for the unchanged head while delivery still requires the live base', () => {
  const f = fixture();
  expect(f.observe()).toMatchObject({ status: 'success', base_sha: base, tested_sha: merge, candidate_sha: head });
  expect(ciNext(f.observe(), 'feature', '17')).toMatchObject({ state: 'verified-green', command: null });
  const strict = ciSnapshot(f.config, { ...f.request, allowPreviousBase: false });
  expect(strict).toMatchObject({ status: 'stale', reason: 'merge_result_base_stale' });
  expect(ciNext(strict, 'feature', '17')).toMatchObject({ command: null, next: asymmetric.stringContaining('deliver refreshes base CI') });
  f.run.display_title = mergeResultTitle('17', merge, head, base, false);
  expect(f.observe().status).toBe('success');
});

it('keeps a requested merge tuple when its run is absent instead of reusing other green', () => {
  const f = fixture(), generated = 'e'.repeat(40), prior = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => endpoint.endsWith(`/commits/${generated}`) ? { sha: generated, parents: [{ sha: moved }, { sha: head }] } : prior(endpoint));
  expect(ciSnapshot(f.config, { ...f.request, merge: { merge: generated, base: moved } })).toMatchObject({ status: 'no-run', tested_sha: generated, base_sha: moved });
  f.runs.length = 0;
  expect(ciSnapshot(f.config, { ...f.request, merge: { merge: generated, base: moved } })).toMatchObject({ status: 'no-run', tested_sha: generated, base_sha: moved });
});

it('makes public CI guidance current while an explicit run remains inspectable', () => {
  const f = fixture();
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(f.config);
  vi.spyOn(occupancy, 'ciOccupancyReport').mockReturnValue({});
  const write = vi.fn<(text: string) => void>();
  const invoke = (...args: string[]): unknown => {
    expect(showCliCi(cliInput(['ci-status', '--config', 'fixture', '--format', 'json', '--sha', head, '--pr', '17', '--ref', 'feature', ...args], write))).toBeUndefined();
    return JSON.parse(write.mock.calls.at(-1)![0]);
  };
  expect(() => invoke('--expected-merge', merge)).toThrow('Expected merge and base');
  for (const options of [
    ['--mode', 'merge-result', '--after-run', '42'],
    ['--wait', '--after-run', '42'],
    ['--wait', '--mode', 'merge-result', '--run', '42', '--after-run', '42'],
    ['--wait', '--mode', 'merge-result', '--after-run', '0'],
    ['--wait', '--mode', 'merge-result', '--after-run', '9007199254740992'],
  ]) expect(() => invoke(...options)).toThrow('after-run requires a positive run ID');
  expect(() => invoke('--mode', 'merge-result', '--expected-merge', 'bad', '--expected-base', base)).toThrow('Expected merge and base');
  expect(invoke()).toMatchObject({ status: 'stale', next: { state: 'stale-merge-base', command: null } });
  expect(invoke('--run', '42')).toMatchObject({ status: 'success', tested_sha: merge });
  const generated = 'e'.repeat(40);
  f.branch.commit.sha = base; f.pull.merge_commit_sha = generated;
  const prior = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => {
    if (endpoint.endsWith(`/commits/${generated}`)) return { sha: generated, parents: [{ sha: base }, { sha: head }] };
    if (endpoint.includes('/runs?')) return { total_count: 0, workflow_runs: [] };
    if (endpoint.includes('/contents/')) return { content: readFileSync('.github/workflows/check.yml').toString('base64') };
    return prior(endpoint);
  });
  expect(invoke()).toMatchObject({ status: 'no-run', tested_sha: generated, next: { state: 'needs-ci', command: asymmetric.stringContaining("--pr '17'") } });
});

it.each([false, true])('follows the emitted wait through base movement, replacing a failed run: %s', async retry => {
  vi.useFakeTimers();
  const f = fixture(), generated = 'e'.repeat(40);
  f.pull.merge_commit_sha = generated;
  f.config.policy.ciWaitInitialMs = 10;
  const current: CiRun = { ...f.run, id: 43, head_sha: moved, status: 'in_progress', conclusion: null, display_title: mergeResultTitle('17', generated, head, moved) };
  const jobs: CiJob[] = f.jobs.map(job => ({ ...job, run_id: 43, head_sha: moved, status: 'in_progress', conclusion: null,
    steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', generated, head, moved, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] }));
  const prior = f.read.getMockImplementation()!;
  const previous = { ...current, id: f.run.id, status: 'completed', conclusion: 'failure' };
  let replacementVisible = !retry;
  f.read.mockImplementation(endpoint => {
    if (endpoint.endsWith(`/commits/${generated}`)) return { sha: generated, parents: [{ sha: moved }, { sha: head }] };
    if (endpoint.includes('/runs?')) return { total_count: 2, workflow_runs: [...(replacementVisible ? [current] : []), retry ? previous : f.run] };
    if (retry && endpoint.includes(`/runs/${previous.id}/`)) return { total_count: jobs.length, jobs: jobs.map(job => ({ ...job, run_id: previous.id, status: 'completed', conclusion: 'failure' })) };
    if (endpoint.endsWith('/runs/43')) return current;
    if (endpoint.includes('/runs/43/')) return { total_count: jobs.length, jobs };
    return prior(endpoint);
  });
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(f.config);
  vi.spyOn(occupancy, 'ciOccupancyReport').mockReturnValue({});
  vi.spyOn(queue, 'dispatchCi').mockReturnValue({ ...f.observe(), status: retry ? 'failure' : 'no-run', run: retry ? previous : null, tested_sha: generated, base_sha: moved });
  const output = vi.fn<(text: string) => void>();
  await dispatchCliCi(cliInput(['ci-dispatch', '--config', 'fixture', '--pr', '17', '--sha', head, '--ref', 'feature'], output));
  const command = shellCommands(output.mock.calls[0][0].split('next: ')[1])[0].slice(1);
  expect(command).toEqual(expect.arrayContaining(['--expected-merge', generated, '--expected-base', moved]));
  f.branch.commit.sha = 'f'.repeat(40); f.pull.merge_commit_sha = 'f'.repeat(40);
  const waiting = showCliCi(cliInput([...command, '--format', 'json'], output));
  if (retry) expect(command).toEqual(expect.arrayContaining(['--after-run', String(previous.id)]));
  replacementVisible = true;
  current.status = 'completed'; current.conclusion = 'success';
  jobs[0].status = 'completed'; jobs[0].conclusion = 'success';
  await vi.advanceTimersByTimeAsync(10);
  await waiting;
  expect(JSON.parse(output.mock.calls.at(-1)![0])).toMatchObject({ status: 'success', tested_sha: generated, base_sha: moved, run: { id: 43 } });
});

it.each(['success', 'failure', 'cancelled'])('follows the selected run through base movement to %s', async conclusion => {
  vi.useFakeTimers();
  const f = fixture();
  f.branch.commit.sha = base;
  f.run.status = 'in_progress'; f.run.conclusion = null;
  f.jobs[0].status = 'in_progress'; f.jobs[0].conclusion = null;
  const waiting = waitForCi(f.config, f.request, vi.fn(), { intervalMs: 100, timeoutMs: 1000 });
  f.branch.commit.sha = moved;
  await vi.advanceTimersByTimeAsync(100);
  f.run.status = 'completed'; f.run.conclusion = conclusion;
  f.jobs[0].status = 'completed'; f.jobs[0].conclusion = conclusion;
  await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toMatchObject({ status: conclusion, run: { id: 42 }, base_sha: base, candidate_sha: head });
});

it.each(['head', 'marker', 'marker-pr', 'marker-head', 'title', 'steps', 'parents', 'base-parent', 'parent-count', 'commit', 'job', 'incomplete'])('refuses invalid retained %s evidence', mode => {
  const f = fixture();
  if (mode === 'head') f.pull.head.sha = moved;
  if (mode === 'marker-pr') f.jobs[0].steps![0].name = `Verify candidate identity · ${mergeResultTitle('18', merge, head, base, false)}`;
  if (mode === 'marker-head') f.jobs[0].steps![0].name = `Verify candidate identity · ${mergeResultTitle('17', merge, moved, base, false)}`;
  if (mode === 'steps') delete f.jobs[0].steps;
  if (mode === 'parent-count') f.commit.parents.pop();
  if (mode === 'base-parent') f.commit.parents[0].sha = moved;
  if (mode === 'marker') f.jobs[0].steps![0].name = 'Verify candidate identity · wrong';
  if (mode === 'title') f.run.display_title = undefined;
  if (mode === 'parents') f.commit.parents[1].sha = moved;
  if (mode === 'commit') f.commit.sha = moved;
  if (mode === 'job') f.jobs[0].run_id = 99;
  if (mode === 'incomplete') {
    const boundary = f.read.getMockImplementation()!;
    f.read.mockImplementation(endpoint => endpoint.includes('/jobs?') ? { total_count: 2, jobs: f.jobs } : boundary(endpoint));
  }
  expect(f.observe().status).not.toBe('success');
  expect(ciSnapshot(f.config, { ...f.request, run: '42' }).status).not.toBe('success');
});

it('discovers retained runs past the first page and ignores unrelated events and workflows', () => {
  const f = fixture();
  const boundary = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => {
    if (endpoint.endsWith('page=1')) return { total_count: 101, workflow_runs: [
      { ...f.run, id: 44, event: 'push' }, { ...f.run, id: 45, path: '.github/workflows/other.yml' }, { ...f.run, id: 46, display_title: 'other' },
    ] };
    return boundary(endpoint);
  });
  expect(f.observe().status).toBe('success');
  expect(f.read).toHaveBeenCalledWith(expect.stringContaining('page=2'));
  f.runs.length = 0;
  expect(f.observe().status).toBe('no-run');
});

it('keeps waiting through base movement before a queued run has any identity step', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.branch.commit.sha = base;
  f.run.status = 'queued'; f.run.conclusion = null;
  const job = f.jobs[0]; f.jobs.length = 0;
  const waiting = waitForCi(f.config, f.request, vi.fn(), { intervalMs: 100, timeoutMs: 1000 });
  f.branch.commit.sha = moved;
  await vi.advanceTimersByTimeAsync(100);
  f.run.status = 'completed'; f.run.conclusion = 'success'; f.jobs.push(job);
  await vi.advanceTimersByTimeAsync(100);
  expect(await waiting).toMatchObject({ status: 'success', run: { id: 42 }, base_sha: base });
});

it('does not substitute another run when pinned discovery returns a different id', () => {
  const f = fixture();
  f.run.id = 99;
  expect(ciSnapshot(f.config, { ...f.request, run: '42', merge: { merge, base } }).status).not.toBe('success');
});

it('prefers verified green and skips a newer run with jobs belonging to another run', () => {
  const f = fixture();
  const newer = { ...f.run, id: 43 };
  f.runs.push({ ...f.run, id: 44, conclusion: 'failure' }, newer);
  const boundary = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => endpoint.endsWith('/runs/43') ? newer : boundary(endpoint));
  expect(f.observe()).toMatchObject({ status: 'success', run: { id: 42 } });
});

it.each(['success', 'cancelled'])('retains older %s evidence without displacing a known current-base pending run', older => {
  const f = fixture();
  if (older === 'cancelled') {
    f.run.conclusion = 'cancelled'; f.jobs[0].conclusion = 'cancelled';
    f.run.display_title = mergeResultTitle('17', merge, head, base, false);
  }
  const current = 'e'.repeat(40);
  f.pull.merge_commit_sha = current;
  const pending: CiRun = { ...f.run, id: 43, status: 'in_progress', conclusion: null, display_title: mergeResultTitle('17', current, head, moved) };
  f.runs.push(pending);
  const jobs = f.jobs.map(job => ({ ...job, run_id: 43, status: 'in_progress', conclusion: null,
    steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', current, head, moved, false)}`, status: 'completed', conclusion: 'success' }, ...mergeCheckSteps()] }));
  if (older === 'cancelled') jobs.length = 0;
  const boundary = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => {
    if (endpoint.endsWith(`/commits/${current}`)) return { sha: current, parents: [{ sha: moved }, { sha: head }] };
    if (endpoint.endsWith('/runs/43')) return pending;
    if (endpoint.includes('/runs/43/attempts/')) return { total_count: jobs.length, jobs };
    return boundary(endpoint);
  });
  expect(f.observe()).toMatchObject(older === 'success' ? { status: 'success', run: { id: 42 }, base_sha: base } : { status: 'pending', run: { id: 43 } });
  expect(ciSnapshot(f.config, { ...f.request, run: '43' })).toMatchObject({ status: 'pending', run: { id: 43 }, base_sha: moved });
});

it.each(['failure', 'cancelled', 'pending'] as const)('finds head green on page two past a newer %s among 101 runs', status => {
  const f = fixture();
  const newer: CiRun = { ...f.run, id: 43, status: status === 'pending' ? 'in_progress' : 'completed', conclusion: status === 'pending' ? null : status };
  const newerJobs = f.jobs.map(job => ({ ...job, run_id: 43, status: newer.status, conclusion: newer.conclusion }));
  const firstPage = [newer, ...Array.from({ length: 99 }, (_, index) => ({ ...f.run, id: 100 + index, display_title: 'Unrelated head' }))];
  const boundary = f.read.getMockImplementation()!;
  f.read.mockImplementation(endpoint => {
    if (endpoint.endsWith('page=1')) return { total_count: 101, workflow_runs: firstPage };
    if (endpoint.endsWith('page=2')) return { total_count: 101, workflow_runs: [f.run] };
    if (endpoint.endsWith('/runs/43')) return newer;
    if (endpoint.includes('/runs/43/attempts/')) return { total_count: newerJobs.length, jobs: newerJobs };
    return boundary(endpoint);
  });
  expect(f.observe()).toMatchObject({ status: 'success', run: { id: 42 } });
  expect(f.read).toHaveBeenCalledWith(expect.stringContaining('page=2'));
  f.read.mockClear();
  expect(ciSnapshot(f.config, { ...f.request, run: '43' })).toMatchObject({ status, run: { id: 43 } });
  expect(f.read.mock.calls.some(([endpoint]) => /[?&]page=/.test(endpoint))).toBe(false);
  f.run.conclusion = 'failure'; f.jobs[0].conclusion = 'failure';
  expect(f.observe()).toMatchObject({ status, run: { id: 43 } });
});

it('retains merge evidence whose required job is on the second page', () => {
  const f = fixture();
  const boundary = f.read.getMockImplementation()!;
  const optional = Array.from({ length: 100 }, (_, index) => ({ ...f.jobs[0], id: 1000 + index, name: 'optional', steps: [] }));
  f.read.mockImplementation(endpoint => endpoint.includes('/jobs?')
    ? { total_count: 101, jobs: endpoint.endsWith('page=2') ? f.jobs : optional }
    : boundary(endpoint));
  expect(f.observe()).toMatchObject({ status: 'success', jobs: asymmetric.arrayContaining(f.jobs) });
  expect(f.read).toHaveBeenCalledWith(expect.stringContaining('/jobs?per_page=100&page=2'));
});

it('bounds a 3,000-run history by event and head committer date and exits an undispatched wait', async () => {
  const f = fixture();
  const boundary = f.read.getMockImplementation()!;
  f.branch.commit.sha = base;
  const history = Array.from({ length: 3000 }, (_, index) => ({ ...f.run, id: 4000 - index,
    display_title: 'Unrelated head', created_at: '2020-01-01T00:00:00Z' }));
  f.read.mockImplementation(endpoint => {
    if (endpoint.includes('/runs?')) {
      const query = new URLSearchParams(endpoint.split('?')[1]);
      if (query.has('head_sha')) return { total_count: 0, workflow_runs: [] };
      expect(query.get('event')).toBe('workflow_dispatch');
      expect(query.get('created')).toBe(`>=${f.run.created_at}`);
      const page = Number(query.get('page'));
      return { total_count: history.length, workflow_runs: history.slice((page - 1) * 100, page * 100) };
    }
    return boundary(endpoint);
  });
  const progress = vi.fn();
  await waitForCi(f.config, f.request, progress);
  expect(f.read.mock.calls.filter(([endpoint]) => endpoint.includes('/runs?'))).toHaveLength(1);
  expect(progress).toHaveBeenCalledExactlyOnceWith('no candidate run for this head; dispatch with ci-dispatch\n');
});

it('uses at most five REST reads for a pinned merge-result poll', () => {
  const f = fixture();
  expect(ciSnapshot(f.config, { ...f.request, run: '42', merge: { merge, base } })).toMatchObject({ status: 'success' });
  expect(f.read.mock.calls).toHaveLength(4);
});

it.each(['success', 'timeout'] as const)('waits for delayed exact-attempt step evidence until %s', async outcome => {
  vi.useFakeTimers();
  const f = fixture();
  const summary = f.jobs[0].steps!.at(-1)!;
  summary.status = 'in_progress';
  summary.conclusion = null;
  const pending = f.observe();
  expect(pending).toMatchObject({ status: 'pending', reason: 'required_step_evidence_pending' });
  expect(ciNext(pending, 'feature', '17').command).toBeNull();
  const waiting = waitForCi(f.config, f.request, vi.fn(), { initial: pending, intervalMs: 10, timeoutMs: 30 });
  if (outcome === 'success') {
    summary.status = 'completed';
    summary.conclusion = 'success';
  }
  await vi.advanceTimersByTimeAsync(30);
  expect(await waiting).toMatchObject({
    status: outcome === 'success' ? 'success' : 'unavailable',
    reason: outcome === 'success' ? 'all_jobs_succeeded' : 'wait_timeout',
    run: { id: 42, run_attempt: 1 },
  });
});

it('rejects a terminal incompatible plan even with another step pending', () => {
  const f = fixture();
  const [, plan, structure] = f.jobs[0].steps!;
  plan.conclusion = 'failure';
  structure.conclusion = null;
  expect(f.observe()).toMatchObject({ status: 'unavailable', reason: 'incompatible_check_plan' });
});
