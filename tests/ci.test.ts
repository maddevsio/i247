import * as childProcess from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ciNext, ciSnapshot } from '../src/ci.js';
import { configuration as config, candidateSha as head, previousSha as merge, nativeCiEvidence } from './fixture.js';
import { parseConfig } from '../src/config.js';
import { runCli } from '../src/cli.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const { run, jobs: [job] } = nativeCiEvidence();
function reply(...values: unknown[]) {
  for (const value of values) vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof childProcess.spawnSync>);
}
function observe(runChanges = {}, jobs: unknown[] = [job], count = jobs.length) {
  reply({ ...run, ...runChanges }, { total_count: count, jobs });
  return ciSnapshot(config(), { project: 'sample', sha: head, run: '42' });
}
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

describe('direct authenticated CI observation', () => {
  it('observes only the selected project CI contract, without falling back to global CI', () => {
    const settings = config();
    settings.projects.other = structuredClone(settings.projects.sample);
    settings.projects.other.githubReadiness!.repository = 'other/repo';
    settings.projects.other.githubReadiness!.ciSource = { repository: 'other/repo', workflow: 'other.yml', requiredJobs: ['other-check'] };
    reply({ ...run, path: '.github/workflows/other.yml' }, { total_count: 1, jobs: [{ ...job, name: 'other-check' }] });
    expect(ciSnapshot(settings, { sha: head, run: '42', project: 'other' })).toMatchObject({ status: 'success', repository: 'other/repo', workflow: 'other.yml', required_jobs: ['other-check'] });
    expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain('repos/other/repo/actions/runs/42');
    vi.mocked(childProcess.spawnSync).mockClear();
    delete settings.projects.other.githubReadiness!.ciSource;
    const absent = ciSnapshot(settings, { sha: head, project: 'other' });
    expect(absent).toMatchObject({ status: 'unavailable', reason: 'unconfigured', repository: null });
    expect(ciNext(absent, 'feature')).toMatchObject({ state: 'unavailable', command: null });
    for (const project of ['', 'missing', '__proto__']) expect(() => ciSnapshot(settings, { sha: head, project })).toThrow('Unknown project');
    expect(() => ciSnapshot({}, { sha: head, project: 'other' })).toThrow('Unknown project');
    delete settings.projects.other.githubReadiness;
    expect(ciSnapshot(settings, { sha: head, project: 'other' })).toMatchObject({ status: 'unavailable', reason: 'unconfigured' });
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
  });

  it('preserves run/job/source identity and terminal evidence', () => {
    expect(observe()).toMatchObject({ status: 'success', candidate_sha: head, tested_sha: head, identity: 'head',
      source: 'github-actions/gh-api', run, jobs: [job], observed_at: expect.any(String) });
    expect(childProcess.spawnSync).toHaveBeenNthCalledWith(1, 'gh', ['api', '--hostname', 'github.com', 'repos/maddevsio/project-24-7/actions/runs/42'], expect.objectContaining({ timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] }));
    expect(vi.mocked(childProcess.spawnSync).mock.calls[1][1]).toContain('repos/maddevsio/project-24-7/actions/runs/42/attempts/1/jobs?per_page=100');
  });

  it('discovers only the latest run for the explicit full SHA and configured workflow', () => {
    reply({ total_count: 1, workflow_runs: [run] }, run, { total_count: 1, jobs: [job] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head }).status).toBe('success');
    expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/maddevsio/project-24-7/actions/workflows/check.yml/runs?head_sha=${head}&per_page=100`);
  });

  it('reuses only terminal, identity-validated jobs within the supplied operation and rechecks the run', () => {
    const jobs = new Map<string, (typeof job)[]>();
    reply(run, { total_count: 1, jobs: [job] }, run);
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }, jobs).status).toBe('success');
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }, jobs).status).toBe('success');
    expect(childProcess.spawnSync).toHaveBeenCalledTimes(3);
    reply({ ...run, run_attempt: 2 }, { total_count: 1, jobs: [{ ...job, run_attempt: 2 }] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }, jobs).run?.run_attempt).toBe(2);
    reply({ ...run, status: 'in_progress', conclusion: null }, { total_count: 1, jobs: [{ ...job, status: 'in_progress' }] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }, jobs).status).toBe('pending');
    reply({ ...run, head_sha: merge });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }, jobs).status).toBe('stale');
  });

  it('never treats empty discovery, empty jobs or missing required jobs as success', () => {
    reply({ total_count: 0, workflow_runs: [] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head })).toMatchObject({ status: 'no-run', run: null });
    expect(observe({}, [])).toMatchObject({ status: 'unavailable', reason: 'missing_required_jobs' });
    expect(observe({}, [{ ...job, name: 'other' }]).status).toBe('unavailable');
  });

  it.each(['queued', 'in_progress', 'waiting'])('keeps %s runs pending', status => {
    expect(observe({ status, conclusion: null }).status).toBe('pending');
  });

  it('waits for job terminal state including post-actions', () => {
    expect(observe({}, [{ ...job, status: 'in_progress', completed_at: null }]).status).toBe('pending');
  });

  it('keeps cancelled, failing, skipped and malformed completion distinct from success', () => {
    expect(observe({ conclusion: 'cancelled' }).status).toBe('cancelled');
    expect(observe({}, [{ ...job, conclusion: 'cancelled' }]).status).toBe('cancelled');
    expect(observe({ conclusion: 'failure' }).status).toBe('failure');
    for (const conclusion of ['failure', 'skipped', 'neutral', null]) {
      expect(observe({}, [{ ...job, conclusion }]).status).toBe('failure');
    }
    expect(observe({}, [{ ...job, completed_at: null }]).status).toBe('failure');
    expect(observe({}, [job, { ...job, id: 101, name: 'extra', conclusion: 'failure' }]).status).toBe('failure');
  });

  it('rejects wrong run, workflow, SHA, attempt and truncated job lists', () => {
    for (const change of [{ id: 43 }, { head_sha: merge }, { path: '.github/workflows/other.yml' }]) {
      reply({ ...run, ...change });
      expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }).status).toBe('stale');
    }
    for (const change of [{ run_id: 43 }, { run_attempt: 2 }, { head_sha: merge }]) {
      expect(observe({}, [{ ...job, ...change }]).status).toBe('stale');
    }
    expect(observe({}, [job], 101)).toMatchObject({ status: 'unavailable', reason: 'incomplete_jobs' });
  });

  it('requires explicit current PR merge identity and refuses PR runs as exact-head evidence', () => {
    reply({ ...run, event: 'pull_request' });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }).reason).toBe('pr_merge_is_not_exact_head');
    const request = { sha: head, run: '42', pr: '4', mode: 'pr-merge' };
    for (const change of [{ head: { sha: merge } }, { state: 'closed' }, { merge_commit_sha: null }]) {
      reply({ head: { sha: head }, merge_commit_sha: merge, state: 'open', ...change });
      expect(ciSnapshot(config(), { ...request, project: 'sample' })).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
    }
    const pr = { head: { sha: head }, merge_commit_sha: merge, state: 'open' };
    reply(pr, { ...run, head_sha: merge });
    expect(ciSnapshot(config(), { ...request, project: 'sample' }).reason).toBe('not_pr_merge_run');
    reply(pr, { ...run, event: 'pull_request' });
    expect(ciSnapshot(config(), { ...request, project: 'sample' }).reason).toBe('run_identity_mismatch');
    reply(pr, { ...run, head_sha: merge, event: 'pull_request' }, { total_count: 1, jobs: [{ ...job, head_sha: merge }] });
    expect(ciSnapshot(config(), { ...request, project: 'sample' })).toMatchObject({ status: 'success', identity: 'pr-merge', candidate_sha: head, tested_sha: merge });
  });

  it('returns unavailable for absent config, authentication/API/JSON/schema/timeout/output errors without leaking stderr', () => {
    const absent = config();
    delete absent.projects.sample.githubReadiness!.ciSource;
    expect(ciSnapshot(absent, { project: 'sample', sha: head }).reason).toBe('unconfigured');
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
    for (const result of [{ status: 1, stderr: 'secret' }, { status: 0, error: new Error('timeout') }, { status: 0, stdout: 'invalid' }, { status: 0, stdout: '{}' }]) {
      vi.mocked(childProcess.spawnSync).mockReturnValueOnce(result as unknown as ReturnType<typeof childProcess.spawnSync>);
      expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' })).toMatchObject({ status: 'unavailable', reason: 'github_or_payload_unavailable' });
    }
    vi.mocked(childProcess.spawnSync).mockImplementationOnce(() => { throw new Error('spawn unavailable'); });
    expect(ciSnapshot(config(), { project: 'sample', sha: head }).status).toBe('unavailable');
    reply(run, {});
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }).status).toBe('unavailable');
  });

  it('validates trusted configuration and command selectors before contacting GitHub', () => {
    const unbound = config();
    delete unbound.projects.sample.githubReadiness!.ciSource;
    expect(parseConfig(unbound).projects.sample.githubReadiness!.ciSource).toBeUndefined();
    const foreign = config();
    foreign.projects.sample.githubReadiness!.ciSource!.repository = 'other/repo';
    expect(() => parseConfig(foreign)).toThrow('Readiness CI repository must match');
    for (const source of [{ repository: 'bad', workflow: 'check.yml', requiredJobs: ['check'] },
      { repository: 'owner/repo', workflow: '../check.yml', requiredJobs: ['check'] },
      { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: [] },
      { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: ['check', 'check'] }]) {
      expect(() => parseConfig({ ...config(), ciSource: source })).toThrow();
    }
    for (const request of [{}, { sha: 'short' }, { sha: head, run: '-1' },
      { sha: head, mode: 'pr-merge' }, { sha: head, mode: 'pr-merge', run: '42' }, { sha: head, mode: 'other' }]) {
      expect(() => ciSnapshot(config(), { ...request, project: 'sample' })).toThrow();
    }
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
  });

  it('accepts dispatch identity and the current attempt, never an unsupported event or older successful attempt', () => {
    expect(observe({ event: 'workflow_dispatch', run_attempt: 2 }, [{ ...job, run_attempt: 2 }]).status).toBe('success');
    reply({ ...run, event: 'schedule' });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }).reason).toBe('unsupported_head_event');
    reply({ total_count: 1, workflow_runs: [run] }, { ...run, run_attempt: 2, conclusion: 'cancelled' },
      { total_count: 1, jobs: [{ ...job, run_attempt: 2, conclusion: 'cancelled' }] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head }).status).toBe('cancelled');
  });

  it('reuses verified current-SHA green despite separate cancellations or pending runs and repeated observations', () => {
    for (const status of ['completed', 'queued']) {
      reply({ total_count: 2, workflow_runs: [{ ...run, id: 44, status, conclusion: 'cancelled' }, run] }, run,
        { total_count: 1, jobs: [job] });
      const result = ciSnapshot(config(), { project: 'sample', sha: head });
      expect(result.status).toBe('success');
      expect(ciNext(result, 'feature')).toMatchObject({ state: 'verified-green', command: null, run: run.html_url });
    }
    expect(vi.mocked(childProcess.spawnSync).mock.calls.every(call => call[1]?.[0] === 'api' && !call[1]?.includes('--method'))).toBe(true);
  });

  it('does not accept incomplete discovery, PR-only discovery or a green run with invalid required jobs', () => {
    reply({ total_count: 101, workflow_runs: [run] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head }).reason).toBe('incomplete_runs');
    reply({ total_count: 1, workflow_runs: [{ ...run, event: 'pull_request' }] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head }).status).toBe('no-run');
    reply({ total_count: 1, workflow_runs: [run] }, run, { total_count: 0, jobs: [] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head }).reason).toBe('missing_required_jobs');
    const pending = { ...run, id: 44, status: 'in_progress', conclusion: null };
    reply({ total_count: 2, workflow_runs: [pending, run] }, run, { total_count: 0, jobs: [] }, pending, { total_count: 0, jobs: [] });
    const result = ciSnapshot(config(), { project: 'sample', sha: head });
    expect(ciNext(result, 'feature')).toMatchObject({ state: 'wait', command: null, run: pending.html_url });
  });

  it('suggests explicit exact-ref/SHA commands without executing them and distinguishes cancellation from source failure', () => {
    for (const conclusion of ['failure', 'cancelled']) {
      const result = observe({ conclusion });
      expect(ciNext(result, 'feature')).toMatchObject({ state: 'manual-retry', command: "gh run rerun 42 --repo 'maddevsio/project-24-7'", inspect: expect.stringContaining('--log-failed') });
    }
    reply({ total_count: 0, workflow_runs: [] });
    const missing = ciSnapshot(config(), { project: 'sample', sha: head });
    const suggestion = ciNext(missing, "feat/a'$(id)");
    expect(suggestion).toMatchObject({ state: 'needs-ci', sha: head, ref: "feat/a'$(id)", inspect: null });
    expect(suggestion.command).toContain(`--field expected_sha='${head}' --field candidate_short_sha='aaaaaaa'`);
    expect(suggestion.command).toContain("--field candidate_pr=''");
    expect(suggestion.ref_url).toContain('feat%2Fa');
    expect(ciNext(missing, '')).toMatchObject({ state: 'unavailable', command: null, ref_url: null });
    reply({ ...run, head_sha: merge });
    expect(ciNext(ciSnapshot(config(), { project: 'sample', sha: head, run: '42' }), 'feature').state).toBe('needs-ci');
    vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 1 } as ReturnType<typeof childProcess.spawnSync>);
    expect(ciNext(ciSnapshot(config(), { project: 'sample', sha: head }), 'feature')).toMatchObject({ state: 'unavailable', command: null });
  });

  it('binds optional PR context to exact HEAD and generates its dispatch identity through the CLI', () => {
    const pull = { head: { sha: head }, merge_commit_sha: null, state: 'closed' };
    reply(pull, run, { total_count: 1, jobs: [job] });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, pr: '4', run: '42' })).toMatchObject({ status: 'success', identity: 'head', pr: '4', tested_sha: head });
    reply({ ...pull, head: { sha: merge } });
    expect(ciSnapshot(config(), { project: 'sample', sha: head, pr: '4' })).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
    const write = vi.fn();
    reply({ ...pull, state: 'open' }, { total_count: 0, workflow_runs: [] });
    runCli(['--format', 'json', '--config', 'examples/factory.yaml', '--project', 'sample', 'ci-status', '--sha', head, '--pr', '4', '--ref', 'feature'], write);
    const observed = JSON.parse(write.mock.calls[0][0]);
    expect(observed.brief.identity).toBe('PR #4 · aaaaaaa');
    expect(observed.next.command).toContain("--field candidate_pr='4'");
  });

  it('exposes a DB-free JSON CLI and rejects invalid invocation', () => {
    const write = vi.fn();
    reply(run, { total_count: 1, jobs: [job] });
    runCli(['--format', 'json', '--config', 'examples/factory.yaml', '--project', 'sample', 'ci-status', '--sha', head, '--run', '42'], write);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'success' });
    reply({ total_count: 0, workflow_runs: [] });
    runCli(['--format', 'json', '--config', 'examples/factory.yaml', '--project', 'sample', 'ci-status', '--sha', head, '--ref', 'feature'], write);
    expect(JSON.parse(write.mock.calls.at(-1)![0]).next).toMatchObject({ state: 'needs-ci', ref: 'feature', sha: head });
    for (const args of [['ci-status'], ['--config', 'examples/factory.yaml', '--db', 'unused', 'ci-status'],
      ['--config', 'examples/factory.yaml', '--project', 'sample', 'ci-status', 'extra']]) {
      expect(() => runCli(args, write)).toThrow('ci-status requires');
    }
  });
  it('routes standalone CLI CI through the selected target and rejects missing selection', () => {
    const write = vi.fn();
    reply({ total_count: 0, workflow_runs: [] });
    runCli(['--format', 'json', '--config', 'examples/two-target.yaml', '--project', 'alpha', 'ci-status', '--sha', head], write);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ repository: 'example/alpha', workflow: 'alpha.yml', status: 'no-run' });
    expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/example/alpha/actions/workflows/alpha.yml/runs?head_sha=${head}&per_page=100`);
    vi.mocked(childProcess.spawnSync).mockClear();
    expect(() => runCli(['--format', 'json', '--config', 'examples/two-target.yaml', 'ci-status', '--sha', head], write)).toThrow('requires');
    expect(() => runCli(['--format', 'json', '--config', 'examples/two-target.yaml', '--project', 'missing', 'ci-status', '--sha', head], write)).toThrow('Unknown project');
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
  });
  it('isolates identical PR and SHA observations across both configured targets', () => {
    const write = vi.fn();
    for (const project of ['alpha', 'beta']) {
      vi.mocked(childProcess.spawnSync).mockClear();
      reply({ head: { sha: head }, merge_commit_sha: null, state: 'open' }, { total_count: 0, workflow_runs: [] });
      runCli(['--format', 'json', '--config', 'examples/two-target.yaml', '--project', project, 'ci-status', '--sha', head, '--pr', '4', '--ref', 'feature'], write);
      const observed = JSON.parse(write.mock.calls.at(-1)![0]);
      expect(observed).toMatchObject({ repository: `example/${project}`, workflow: `${project}.yml`, candidate_sha: head, pr: '4', status: 'no-run' });
      expect(observed.next.command).toContain(`--repo 'example/${project}'`);
      expect(vi.mocked(childProcess.spawnSync).mock.calls.every(call => call[1]?.some(value => value.includes(`repos/example/${project}/`)))).toBe(true);
    }
  });
});


it('reports run and job timeouts with exact candidate re-dispatch guidance', () => {
  for (const result of [observe({ conclusion: 'timed_out' }), observe({}, [{ ...job, conclusion: 'timed_out' }])]) {
    expect(result).toMatchObject({ status: 'timed_out', reason: 'timed_out' });
    const next = ciNext(result, 'feature', '9');
    expect(next).toMatchObject({ state: 'manual-retry', command: expect.stringContaining('gh workflow run') });
    expect(next.command).toContain(`--field expected_sha='${head}'`);
    expect(next.command).toContain("--field candidate_pr='9'");
    expect(ciNext(result, '').command).toBeNull();
  }
});

it('uses configured or default job budgets without counting queued time or unknown starts', () => {
  vi.useFakeTimers();
  const started = Date.parse(job.started_at!);
  vi.setSystemTime(started + 20 * 60000);
  const running = { ...job, status: 'in_progress', completed_at: null };
  expect(observe({ status: 'in_progress' }, [running]).reason).toBe('not_terminal');
  vi.setSystemTime(started + 20 * 60000 + 1);
  const overdue = observe({ status: 'in_progress' }, [running]);
  expect(overdue).toMatchObject({ status: 'pending', reason: 'timeout_budget_exceeded' });
  expect(ciNext(overdue, 'feature')).toMatchObject({ state: 'stuck?', cancel: "gh run cancel 42 --repo 'maddevsio/project-24-7'", command: expect.stringContaining('gh workflow run') });
  for (const candidate of [{ ...running, started_at: null }, { ...running, status: 'queued' }]) {
    expect(observe({ status: 'in_progress' }, [candidate]).reason).toBe('not_terminal');
  }
  const settings = config();
  delete settings.projects.sample.githubReadiness!.ciSource!.timeoutMinutes;
  reply({ ...run, status: 'in_progress' }, { total_count: 1, jobs: [running] });
  expect(ciSnapshot(settings, { project: 'sample', sha: head, run: '42' }).reason).toBe('timeout_budget_exceeded');
  settings.projects.sample.githubReadiness!.ciSource!.timeoutMinutes = 30;
  reply({ ...run, status: 'in_progress' }, { total_count: 1, jobs: [running] });
  expect(ciSnapshot(settings, { project: 'sample', sha: head, run: '42' }).reason).toBe('not_terminal');
  expect(parseConfig(settings).projects.sample.githubReadiness!.ciSource!.timeoutMinutes).toBe(30);
  settings.projects.sample.githubReadiness!.ciSource!.timeoutMinutes = 0;
  expect(() => parseConfig(settings)).toThrow();
});
