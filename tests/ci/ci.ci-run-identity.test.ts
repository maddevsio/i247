import { job, observe, reply, run } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ciSnapshot } from '../../src/ci/ci.js';
import { configuration as config, candidateSha as head, previousSha as merge } from '../fixtures/fixture.js';


it('preserves run/job/source identity and terminal evidence', () => {
  expect(observe()).toMatchObject({ status: 'success', candidate_sha: head, tested_sha: head, identity: 'head',
    source: 'github-actions/gh-api', run, jobs: [job], observed_at: expect.any(String) });
  expect(childProcess.spawnSync).toHaveBeenNthCalledWith(1, 'gh', ['api', '--hostname', 'github.com', 'repos/maddevsio/i247/actions/runs/42', '--include'], expect.objectContaining({ timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] }));
  expect(vi.mocked(childProcess.spawnSync).mock.calls[1][1]).toContain('repos/maddevsio/i247/actions/runs/42/attempts/1/jobs?per_page=100');
});


it('reuses only terminal, identity-validated jobs within the supplied operation and rechecks the run', () => {
  const jobs = new Map<string, (typeof job)[]>();
  reply(run, { total_count: 1, jobs: [job] }, run);
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }, jobs).status).toBe('success');
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }, jobs).status).toBe('success');
  expect(childProcess.spawnSync).toHaveBeenCalledTimes(3);
  reply({ ...run, run_attempt: 2 }, { total_count: 1, jobs: [{ ...job, run_attempt: 2 }] });
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }, jobs).run?.run_attempt).toBe(2);
  reply({ ...run, status: 'in_progress', conclusion: null }, { total_count: 1, jobs: [{ ...job, status: 'in_progress' }] });
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }, jobs).status).toBe('pending');
  reply({ ...run, head_sha: merge });
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }, jobs).status).toBe('stale');
});


it('rejects wrong run, workflow, SHA, attempt and truncated job lists', () => {
  for (const change of [{ id: 43 }, { head_sha: merge }, { path: '.github/workflows/other.yml' }]) {
    reply({ ...run, ...change });
    expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }).status).toBe('stale');
  }
  for (const change of [{ run_id: 43 }, { run_attempt: 2 }, { head_sha: merge }]) {
    expect(observe({}, [{ ...job, ...change }]).status).toBe('stale');
  }
  expect(observe({}, [job], 101)).toMatchObject({ status: 'unavailable', reason: 'incomplete_jobs' });
});


it('requires explicit current PR merge identity and refuses PR runs as exact-head evidence', () => {
  reply({ ...run, event: 'pull_request' });
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }).reason).toBe('pr_merge_is_not_exact_head');
  const request = { sha: head, run: '42', pr: '4', mode: 'pr-merge' };
  for (const change of [{ head: { sha: merge } }, { state: 'closed' }, { merge_commit_sha: null }]) {
    reply({ head: { sha: head }, merge_commit_sha: merge, state: 'open', ...change });
    expect(ciSnapshot(config(), { ...request, project: 'example' })).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
  }
  const pr = { head: { sha: head }, merge_commit_sha: merge, state: 'open' };
  reply(pr, { ...run, head_sha: merge });
  expect(ciSnapshot(config(), { ...request, project: 'example' }).reason).toBe('not_pr_merge_run');
  reply(pr, { ...run, event: 'pull_request' });
  expect(ciSnapshot(config(), { ...request, project: 'example' }).reason).toBe('run_identity_mismatch');
  reply(pr, { ...run, head_sha: merge, event: 'pull_request' }, { total_count: 1, jobs: [{ ...job, head_sha: merge }] });
  expect(ciSnapshot(config(), { ...request, project: 'example' })).toMatchObject({ status: 'success', identity: 'pr-merge', candidate_sha: head, tested_sha: merge });
});


it('accepts dispatch identity and the current attempt, never an unsupported event or older successful attempt', () => {
  expect(observe({ event: 'workflow_dispatch', run_attempt: 2 }, [{ ...job, run_attempt: 2 }]).status).toBe('success');
  reply({ ...run, event: 'schedule' });
  expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }).reason).toBe('unsupported_head_event');
  reply({ total_count: 1, workflow_runs: [run] }, { ...run, run_attempt: 2, conclusion: 'cancelled' },
    { total_count: 1, jobs: [{ ...job, run_attempt: 2, conclusion: 'cancelled' }] });
  expect(ciSnapshot(config(), { project: 'example', sha: head }).status).toBe('cancelled');
});
