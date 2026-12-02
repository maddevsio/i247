import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { job, reply, run, observe } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import { parseConfig } from '../../src/config/config.js';
import { runCli } from '../../src/cli/cli.js';
import { configuration as config, candidateSha as head, previousSha as merge, scopedConfigFile } from '../fixtures/fixture.js';

{
  it('ignores the prior run during retry discovery and recognizes exact Actions startup failures', () => {
    const failed = { ...run, conclusion: 'startup_failure' };
    reply(failed, { total_count: 0, jobs: [] });
    expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' })).toMatchObject({
      status: 'failure', reason: 'startup_failure',
    });
    reply({ total_count: 1, workflow_runs: [failed] });
    expect(ciSnapshot(config(), { project: 'example', sha: head, afterRun: 42 })).toMatchObject({
      status: 'no-run', reason: 'no_matching_run',
    });
  });

  it('recovers an exact-head run missing from the filtered index without inspecting other SHAs', () => {
    reply({ total_count: 0, workflow_runs: [] },
      { total_count: 100, workflow_runs: [{ ...run, id: 43, head_sha: merge }, run] },
      run, { total_count: 1, jobs: [job] });
    expect(ciSnapshot(config(), { project: 'example', sha: head })).toMatchObject({
      status: 'success', reason: 'all_jobs_succeeded', run: { id: 42, head_sha: head },
    });
    expect(vi.mocked(childProcess.spawnSync).mock.calls.map(([, args]) => args?.find(value => value.startsWith('repos/')))).toEqual([
      `repos/maddevsio/i247/actions/workflows/check.yml/runs?head_sha=${head}&per_page=100`,
      'repos/maddevsio/i247/actions/workflows/check.yml/runs?per_page=30',
      'repos/maddevsio/i247/actions/runs/42',
      'repos/maddevsio/i247/actions/runs/42/attempts/1/jobs?per_page=100',
    ]);
  });

  it('observes only the selected project CI contract, without falling back to global CI', () => {
    const settings = config();
    settings.id = 'other';
    settings.githubReadiness!.repository = 'other/repo';
    settings.githubReadiness!.ciSource = { repository: 'other/repo', workflow: 'other.yml', requiredJobs: ['other-check'] };
    settings.githubReadiness!.requiredChecks = ['other-check'];
    reply({ ...run, path: '.github/workflows/other.yml' }, { total_count: 1, jobs: [{ ...job, name: 'other-check' }] });
    expect(ciSnapshot(settings, { sha: head, run: '42', project: 'other' })).toMatchObject({ status: 'success', repository: 'other/repo', workflow: 'other.yml', required_jobs: ['other-check'] });
    expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain('repos/other/repo/actions/runs/42');
    vi.mocked(childProcess.spawnSync).mockClear();
    delete settings.githubReadiness!.ciSource;
    const absent = ciSnapshot(settings, { sha: head, project: 'other' });
    expect(absent).toMatchObject({ status: 'unavailable', reason: 'unconfigured', repository: null });
    expect(ciNext(absent, 'feature')).toMatchObject({ state: 'unavailable', command: null });
    for (const project of ['', 'missing', '__proto__']) expect(() => ciSnapshot(settings, { sha: head, project })).toThrow('Unknown project');
    expect(() => ciSnapshot({}, { sha: head, project: 'other' })).toThrow('Unknown project');
    delete settings.githubReadiness;
    expect(ciSnapshot(settings, { sha: head, project: 'other' })).toMatchObject({ status: 'unavailable', reason: 'unconfigured' });
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
  });

  it('returns unavailable for absent config, authentication/API/JSON/schema/timeout/output errors without leaking stderr', () => {
    const absent = config();
    delete absent.githubReadiness!.ciSource;
    expect(ciSnapshot(absent, { project: 'example', sha: head }).reason).toBe('unconfigured');
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
    for (const [result, reason] of [
      [{ status: 1, stderr: 'secret' }, 'github_read_failed'],
      [{ status: 0, error: new Error('timeout') }, 'github_read_failed'],
      [{ status: 0, stdout: 'invalid' }, 'invalid_github_payload'],
      [{ status: 0, stdout: '{}' }, 'invalid_github_payload'],
    ]) {
      vi.mocked(childProcess.spawnSync).mockReturnValueOnce(result as unknown as ReturnType<typeof childProcess.spawnSync>);
      expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' })).toMatchObject({ status: 'unavailable', reason });
    }
    vi.mocked(childProcess.spawnSync).mockImplementationOnce(() => { throw new Error('spawn unavailable'); });
    expect(ciSnapshot(config(), { project: 'example', sha: head }).status).toBe('unavailable');
    reply(run, {});
    expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }).status).toBe('unavailable');
  });

  it('validates trusted configuration and command selectors before contacting GitHub', () => {
    const unbound = config();
    delete unbound.githubReadiness!.ciSource;
    expect(parseConfig(unbound).githubReadiness!.ciSource).toBeUndefined();
    const foreign = config();
    foreign.githubReadiness!.ciSource!.repository = 'other/repo';
    expect(() => parseConfig(foreign)).toThrow('Readiness CI repository must match');
    for (const source of [{ repository: 'bad', workflow: 'check.yml', requiredJobs: ['check'] },
      { repository: 'owner/repo', workflow: '../check.yml', requiredJobs: ['check'] },
      { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: [] },
      { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: ['check', 'check'] }]) {
      expect(() => parseConfig({ ...config(), ciSource: source })).toThrow();
    }
    for (const request of [{}, { sha: 'short' }, { sha: head, run: '-1' },
      { sha: head, mode: 'pr-merge' }, { sha: head, mode: 'pr-merge', run: '42' }, { sha: head, mode: 'other' }]) {
      expect(() => ciSnapshot(config(), { ...request, project: 'example' })).toThrow();
    }
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
  });
}

{
  it('preserves run/job/source identity and terminal evidence', () => {
    expect(observe()).toMatchObject({ status: 'success', candidate_sha: head, tested_sha: head, identity: 'head',
      source: 'github-actions/gh-api', run, jobs: [job], observed_at: asymmetric.any(String) });
    expect(childProcess.spawnSync).toHaveBeenNthCalledWith(1, 'gh', ['api', '--hostname', 'github.com', 'repos/maddevsio/i247/actions/runs/42', '--include'], expect.objectContaining({ timeout: 30000, maxBuffer: 2 * 1048576, stdio: ['ignore', 'pipe', 'pipe'] }));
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
    reply(run, { total_count: 101, jobs: [job] }, { total_count: 101, jobs: [] });
    expect(ciSnapshot(config(), { project: 'example', sha: head, run: '42' })).toMatchObject({ status: 'unavailable', reason: 'incomplete_jobs' });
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
}

{
  const fixtureFile = scopedConfigFile();

  it.each(['queued', 'in_progress', 'waiting'])('keeps required %s jobs pending', status => {
    expect(observe({ status, conclusion: null }, [{ ...job, status, conclusion: null }]).status).toBe('pending');
  });

  it('waits for job terminal state including post-actions', () => {
    expect(observe({}, [{ ...job, status: 'in_progress', completed_at: null }]).status).toBe('pending');
  });

  it('keeps cancelled, failing, skipped and malformed completion distinct from success', () => {
    expect(observe({ conclusion: 'cancelled' }).status).toBe('success');
    expect(observe({}, [{ ...job, conclusion: 'cancelled' }]).status).toBe('cancelled');
    expect(observe({ conclusion: 'failure' }).status).toBe('success');
    for (const conclusion of ['failure', 'skipped', 'neutral', null]) {
      expect(observe({}, [{ ...job, conclusion }]).status).toBe('failure');
    }
    expect(observe({}, [{ ...job, completed_at: null }]).status).toBe('failure');
    expect(observe({}, [job, { ...job, id: 101, name: 'extra', conclusion: 'failure' }]).status).toBe('success');
  });

  it('reports native run and job timeouts using existing failure and exact-run retry guidance', async () => {
  for (const result of [observe({ conclusion: 'timed_out' }, [{ ...job, conclusion: 'timed_out' }]), observe({}, [{ ...job, conclusion: 'timed_out' }])]) {
    expect(result).toMatchObject({ status: 'failure', reason: 'timed_out' });
    expect(ciNext(result, 'feature', '4')).toMatchObject({ state: 'manual-retry', command: `i247 ci-dispatch --pr '4' --sha '${head}' --ref 'feature'` });
  }
  const write = vi.fn<(text: string) => void>();
  for (const format of ['json', 'text']) {
    reply({ head: { sha: head }, merge_commit_sha: null, state: 'open' }, { ...run, conclusion: 'timed_out' }, { total_count: 1, jobs: [{ ...job, conclusion: 'timed_out' }] }, { head: { sha: head }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
    await runCli(['--format', format, '--config', fixtureFile.path, 'ci-status', '--sha', head, '--run', '42', '--pr', '4', '--ref', 'feature'], write);
    expect(write.mock.calls.at(-1)![0]).toContain('timed_out');
    expect(write.mock.calls.at(-1)![0]).toContain('i247 ci-dispatch');
  }
  });
}

{
  it('discovers main pushes by full SHA and workflow without a SHA in the title', () => {
    const main = { ...run, event: 'push', head_branch: 'main', display_title: 'main · Checks' };
    reply({ total_count: 1, workflow_runs: [main] }, main, { total_count: 1, jobs: [job] });
    expect(ciSnapshot(config(), { project: 'example', sha: head }).status).toBe('success');
    expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/maddevsio/i247/actions/workflows/check.yml/runs?head_sha=${head}&per_page=100`);
  });

  it('never treats empty discovery, empty jobs or missing required jobs as success', () => {
    reply({ total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] });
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
    reply({ total_count: 101, workflow_runs: [run] }, { total_count: 101, workflow_runs: [] });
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
  settings.githubReadiness!.ciSource!.requiredJobs = ['optional-job'];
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
}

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

it('reads later run and job pages before deciding exact-head CI', () => {
  const runs = Array.from({ length: 100 }, (_, index) => ({ ...run, id: 100 + index, event: 'pull_request' }));
  const jobs = Array.from({ length: 100 }, (_, index) => ({ ...job, id: 1000 + index, name: 'optional' }));
  reply({ total_count: 101, workflow_runs: runs }, { total_count: 101, workflow_runs: [run] },
    run, { total_count: 101, jobs }, { total_count: 101, jobs: [job] });
  expect(ciSnapshot(config(), { project: 'example', sha: head })).toMatchObject({ status: 'success', jobs: asymmetric.arrayContaining([job]) });
  const endpoints = vi.mocked(childProcess.spawnSync).mock.calls.map(call => call[1]![3]);
  expect(endpoints).toContain(`repos/maddevsio/i247/actions/workflows/check.yml/runs?head_sha=${head}&per_page=100&page=2`);
  expect(endpoints).toContain('repos/maddevsio/i247/actions/runs/42/attempts/1/jobs?per_page=100&page=2');
});
