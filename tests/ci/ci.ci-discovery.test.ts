import { job, observe, reply, run } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import { configuration as config, candidateSha as head } from '../fixtures/fixture.js';


it('discovers only the latest run for the explicit full SHA and configured workflow', () => {
  reply({ total_count: 1, workflow_runs: [run] }, run, { total_count: 1, jobs: [job] });
  expect(ciSnapshot(config(), { project: 'example', sha: head }).status).toBe('success');
  expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/maddevsio/i247/actions/workflows/check.yml/runs?head_sha=${head}&per_page=100`);
});


it('never treats empty discovery, empty jobs or missing required jobs as success', () => {
  reply({ total_count: 0, workflow_runs: [] });
  expect(ciSnapshot(config(), { project: 'example', sha: head })).toMatchObject({ status: 'no-run', run: null });
  expect(observe({}, [])).toMatchObject({ status: 'unavailable', reason: 'missing_required_jobs' });
  expect(observe({}, [{ ...job, name: 'other' }]).status).toBe('unavailable');
  expect(observe({ status: 'queued', conclusion: null }, []).status).toBe('pending');
});


it('reuses verified current-SHA green despite separate cancellations or pending runs and repeated observations', () => {
  for (const status of ['completed', 'queued']) {
    reply({ total_count: 2, workflow_runs: [{ ...run, id: 44, status, conclusion: 'cancelled' }, run] }, run,
      { total_count: 1, jobs: [job] });
    const result = ciSnapshot(config(), { project: 'example', sha: head });
    expect(result.status).toBe('success');
    expect(ciNext(result, 'feature')).toMatchObject({ state: 'verified-green', command: null, run: run.html_url });
  }
  expect(vi.mocked(childProcess.spawnSync).mock.calls.every(call => call[1]?.[0] === 'api' && !call[1]?.includes('--method'))).toBe(true);
});


it('does not accept incomplete discovery, PR-only discovery or a green run with invalid required jobs', () => {
  reply({ total_count: 101, workflow_runs: [run] });
  expect(ciSnapshot(config(), { project: 'example', sha: head }).reason).toBe('incomplete_runs');
  reply({ total_count: 1, workflow_runs: [{ ...run, event: 'pull_request' }] });
  expect(ciSnapshot(config(), { project: 'example', sha: head }).status).toBe('no-run');
  reply({ total_count: 1, workflow_runs: [run] }, run, { total_count: 0, jobs: [] });
  expect(ciSnapshot(config(), { project: 'example', sha: head }).reason).toBe('missing_required_jobs');
  const pending = { ...run, id: 44, status: 'in_progress', conclusion: null };
  reply({ total_count: 2, workflow_runs: [pending, run] }, run, { total_count: 0, jobs: [] }, pending, { total_count: 1, jobs: [{ ...job, run_id: 44, status: 'in_progress' }] });
  const result = ciSnapshot(config(), { project: 'example', sha: head });
  expect(ciNext(result, 'feature')).toMatchObject({ state: 'wait', command: null, run: pending.html_url });
});


it('uses requiredChecks over legacy job names and discovers green in cancelled runs', () => {
const settings = config();
settings.projects.example.githubReadiness!.ciSource!.requiredJobs = ['optional-job'];
const cancelled = { ...run, conclusion: 'cancelled' };
reply({ total_count: 1, workflow_runs: [cancelled] }, cancelled, { total_count: 1, jobs: [job] });
expect(ciSnapshot(settings, { project: 'example', sha: head })).toMatchObject({ status: 'success', required_jobs: ['check'] });
});


it.each([
{ conclusion: 'success', status: 'success', id: 42 },
{ conclusion: 'cancelled', status: 'failure', id: 44 },
])('discovers older required $conclusion after a newer failure', ({ conclusion, status, id }) => {
const newer = { ...run, id: 44, conclusion: 'failure' };
const older = { ...run, conclusion: 'cancelled' };
reply({ total_count: 2, workflow_runs: [newer, older] }, newer,
  { total_count: 1, jobs: [{ ...job, run_id: 44, conclusion: 'failure' }] }, older,
  { total_count: 1, jobs: [{ ...job, conclusion }] });
expect(ciSnapshot(config(), { project: 'example', sha: head })).toMatchObject({ status, run: { id } });
});

it.each(['same', 'different', 'later'])('classifies %s-ref cancellation against newer pending work', mode => {
  const cancelled = { ...run, id: mode === 'later' ? 45 : 42, head_branch: mode === 'different' ? 'other' : run.head_branch, conclusion: 'cancelled' };
  const pending = { ...run, id: 44, status: 'in_progress', conclusion: null };
  const pendingJobs = { total_count: 1, jobs: [{ ...job, run_id: 44, status: 'in_progress' }] };
  const cancelledJobs = { total_count: 1, jobs: [{ ...job, run_id: cancelled.id, conclusion: 'cancelled' }] };
  reply({ total_count: 2, workflow_runs: [cancelled, pending] },
    ...(mode === 'later' ? [cancelled, cancelledJobs, pending, pendingJobs] : [pending, pendingJobs, cancelled, cancelledJobs]));
  const result = ciSnapshot(config(), { project: 'example', sha: head });
  expect(result.status).toBe('pending');
  expect(ciNext(result, 'feature').state).toBe(mode === 'same' ? 'superseded' : 'wait');
});
