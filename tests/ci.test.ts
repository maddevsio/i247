import * as childProcess from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ciSnapshot } from '../src/ci.js';
import { configuration as config } from './fixture.js';
import { parseConfig } from '../src/config.js';
import { runCli } from '../src/cli.js';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn() }));
const head = 'a'.repeat(40);
const merge = 'b'.repeat(40);
const time = '2026-11-10T18:59:36Z';
const run = { id: 42, head_sha: head, path: '.github/workflows/check.yml', event: 'push', run_attempt: 1,
  status: 'completed', conclusion: 'success', created_at: time, updated_at: time, html_url: 'https://github.com/run/42' };
const job = { id: 100, run_id: 42, run_attempt: 1, head_sha: head, name: 'check', status: 'completed', conclusion: 'success',
  started_at: time, completed_at: time, html_url: 'https://github.com/job/100', runner_name: 'fleet-ci-01', labels: ['linux', 'fleet-ci'] };
function reply(...values: unknown[]) {
  for (const value of values) vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof childProcess.spawnSync>);
}
function observe(runChanges = {}, jobs: unknown[] = [job], count = jobs.length) {
  reply({ ...run, ...runChanges }, { total_count: count, jobs });
  return ciSnapshot(config(), { sha: head, run: '42' });
}
afterEach(() => vi.resetAllMocks());

describe('direct authenticated CI observation', () => {
  it('preserves run/job/source identity and terminal evidence', () => {
    expect(observe()).toMatchObject({ status: 'success', candidate_sha: head, tested_sha: head, identity: 'head',
      source: 'github-actions/gh-api', run, jobs: [job], observed_at: expect.any(String) });
    expect(childProcess.spawnSync).toHaveBeenNthCalledWith(1, 'gh', ['api', '--hostname', 'github.com', 'repos/maddevsio/project-24-7/actions/runs/42'], expect.objectContaining({ timeout: 30000, maxBuffer: 1048576, stdio: ['ignore', 'pipe', 'pipe'] }));
    expect(vi.mocked(childProcess.spawnSync).mock.calls[1][1]).toContain('repos/maddevsio/project-24-7/actions/runs/42/attempts/1/jobs?per_page=100');
  });

  it('discovers only the latest run for the explicit full SHA and configured workflow', () => {
    reply({ workflow_runs: [run] }, run, { total_count: 1, jobs: [job] });
    expect(ciSnapshot(config(), { sha: head }).status).toBe('success');
    expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/maddevsio/project-24-7/actions/workflows/check.yml/runs?head_sha=${head}&event=push&per_page=1`);
  });

  it('never treats empty discovery, empty jobs or missing required jobs as success', () => {
    reply({ workflow_runs: [] });
    expect(ciSnapshot(config(), { sha: head })).toMatchObject({ status: 'no-run', run: null });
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
    for (const conclusion of ['failure', 'skipped', 'neutral', 'timed_out', null]) {
      expect(observe({}, [{ ...job, conclusion }]).status).toBe('failure');
    }
    expect(observe({}, [{ ...job, completed_at: null }]).status).toBe('failure');
    expect(observe({}, [job, { ...job, id: 101, name: 'extra', conclusion: 'failure' }]).status).toBe('failure');
  });

  it('rejects wrong run, workflow, SHA, attempt and truncated job lists', () => {
    for (const change of [{ id: 43 }, { head_sha: merge }, { path: '.github/workflows/other.yml' }]) {
      reply({ ...run, ...change });
      expect(ciSnapshot(config(), { sha: head, run: '42' }).status).toBe('stale');
    }
    for (const change of [{ run_id: 43 }, { run_attempt: 2 }, { head_sha: merge }]) {
      expect(observe({}, [{ ...job, ...change }]).status).toBe('stale');
    }
    expect(observe({}, [job], 101)).toMatchObject({ status: 'unavailable', reason: 'incomplete_jobs' });
  });

  it('requires explicit current PR merge identity and refuses PR runs as exact-head evidence', () => {
    reply({ ...run, event: 'pull_request' });
    expect(ciSnapshot(config(), { sha: head, run: '42' }).reason).toBe('pr_merge_is_not_exact_head');
    const request = { sha: head, run: '42', pr: '4', mode: 'pr-merge' };
    for (const change of [{ head: { sha: merge } }, { state: 'closed' }, { merge_commit_sha: null }]) {
      reply({ head: { sha: head }, merge_commit_sha: merge, state: 'open', ...change });
      expect(ciSnapshot(config(), request)).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
    }
    const pr = { head: { sha: head }, merge_commit_sha: merge, state: 'open' };
    reply(pr, { ...run, head_sha: merge });
    expect(ciSnapshot(config(), request).reason).toBe('not_pr_merge_run');
    reply(pr, { ...run, event: 'pull_request' });
    expect(ciSnapshot(config(), request).reason).toBe('run_identity_mismatch');
    reply(pr, { ...run, head_sha: merge, event: 'pull_request' }, { total_count: 1, jobs: [{ ...job, head_sha: merge }] });
    expect(ciSnapshot(config(), request)).toMatchObject({ status: 'success', identity: 'pr-merge', candidate_sha: head, tested_sha: merge });
  });

  it('returns unavailable for absent config, authentication/API/JSON/schema/timeout/output errors without leaking stderr', () => {
    const absent = config();
    delete absent.ciSource;
    expect(ciSnapshot(absent, { sha: head }).reason).toBe('unconfigured');
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
    for (const result of [{ status: 1, stderr: 'secret' }, { status: 0, error: new Error('timeout') }, { status: 0, stdout: 'invalid' }, { status: 0, stdout: '{}' }]) {
      vi.mocked(childProcess.spawnSync).mockReturnValueOnce(result as unknown as ReturnType<typeof childProcess.spawnSync>);
      expect(ciSnapshot(config(), { sha: head, run: '42' })).toMatchObject({ status: 'unavailable', reason: 'github_or_payload_unavailable' });
    }
    vi.mocked(childProcess.spawnSync).mockImplementationOnce(() => { throw new Error('spawn unavailable'); });
    expect(ciSnapshot(config(), { sha: head }).status).toBe('unavailable');
    reply(run, {});
    expect(ciSnapshot(config(), { sha: head, run: '42' }).status).toBe('unavailable');
  });

  it('validates trusted configuration and command selectors before contacting GitHub', () => {
    for (const source of [{ repository: 'bad', workflow: 'check.yml', requiredJobs: ['check'] },
      { repository: 'owner/repo', workflow: '../check.yml', requiredJobs: ['check'] },
      { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: [] },
      { repository: 'owner/repo', workflow: 'check.yml', requiredJobs: ['check', 'check'] }]) {
      expect(() => parseConfig({ ...config(), ciSource: source })).toThrow();
    }
    for (const request of [{}, { sha: 'short' }, { sha: head, run: '-1' }, { sha: head, pr: '4' },
      { sha: head, mode: 'pr-merge' }, { sha: head, mode: 'pr-merge', run: '42' }, { sha: head, mode: 'other' }]) {
      expect(() => ciSnapshot(config(), request)).toThrow();
    }
    expect(childProcess.spawnSync).not.toHaveBeenCalled();
  });

  it('exposes a DB-free JSON CLI and rejects invalid invocation', () => {
    const write = vi.fn();
    reply(run, { total_count: 1, jobs: [job] });
    runCli(['--config', 'examples/factory.yaml', 'ci-status', '--sha', head, '--run', '42'], write);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'success' });
    for (const args of [['ci-status'], ['--config', 'examples/factory.yaml', '--db', 'unused', 'ci-status'],
      ['--config', 'examples/factory.yaml', 'ci-status', 'extra']]) {
      expect(() => runCli(args, write)).toThrow('ci-status requires');
    }
  });
});
