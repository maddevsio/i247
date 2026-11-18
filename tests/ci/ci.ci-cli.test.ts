import { job, observe, reply, run, targets } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import * as cli from '../../src/cli/cli.js';
import { scopedConfigFile, configuration as config, candidateSha as head, previousSha as merge } from '../fixtures/fixture.js';
import { showCliCi } from '../../src/cli/cli-ci.js';
import { cliInput } from '../../src/cli/cli-input.js';

const fixtureFile = scopedConfigFile();


it('suggests explicit exact-ref/SHA commands without executing them and distinguishes cancellation from source failure', () => {
  for (const conclusion of ['failure', 'cancelled']) {
    const result = observe({ conclusion }, [{ ...job, conclusion }]);
    expect(ciNext(result, 'feature', '4')).toMatchObject({ state: conclusion === 'cancelled' ? 'cancelled' : 'manual-retry', command: `i247 ci-dispatch --project 'example' --pr '4' --sha '${head}' --ref 'feature'`, inspect: expect.stringContaining('--log-failed') });
  }
  reply({ total_count: 0, workflow_runs: [] });
  const missing = ciSnapshot(config(), { project: 'example', sha: head });
  const suggestion = ciNext(missing, "feat/a'$(id)", '4');
  expect(suggestion).toMatchObject({ state: 'needs-ci', sha: head, ref: "feat/a'$(id)", inspect: null });
  expect(suggestion.command).toContain(`i247 ci-dispatch --project 'example' --pr '4' --sha '${head}'`);
  expect(suggestion.command).toContain("--ref 'feat/a'\\''$(id)'");
  expect(suggestion.ref_url).toContain('feat%2Fa');
  expect(ciNext(missing, '')).toMatchObject({ state: 'unavailable', command: null, ref_url: null });
  reply({ ...run, head_sha: merge });
  expect(ciNext(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }), 'feature').state).toBe('needs-ci');
  vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 1 } as ReturnType<typeof childProcess.spawnSync>);
  expect(ciNext(ciSnapshot(config(), { project: 'example', sha: head }), 'feature')).toMatchObject({ state: 'unavailable', command: null });
});


it('binds optional PR context to exact HEAD and generates its dispatch identity through the CLI', () => {
  const pull = { head: { sha: head }, merge_commit_sha: null, state: 'closed' };
  reply(pull, run, { total_count: 1, jobs: [job] });
  expect(ciSnapshot(config(), { project: 'example', sha: head, pr: '4', run: '42' })).toMatchObject({ status: 'success', identity: 'head', pr: '4', tested_sha: head });
  reply({ ...pull, head: { sha: merge } });
  expect(ciSnapshot(config(), { project: 'example', sha: head, pr: '4' })).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
  const write = vi.fn();
  reply({ ...pull, state: 'open' }, { total_count: 0, workflow_runs: [] }, { head: { sha: head }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
  cli.runCli(['--format', 'json', '--config', fixtureFile.path, '--project', 'example', 'ci-status', '--sha', head, '--pr', '4', '--ref', 'feature'], write);
  const observed = JSON.parse(write.mock.calls[0][0]);
  expect(observed.brief.identity).toBe('PR #4 · aaaaaaa');
  expect(observed.next.command).toContain("--pr '4'");
});


it('exposes a DB-free JSON CLI and rejects invalid invocation', () => {
  expect(() => showCliCi(cliInput(['ci-status', '--project', 'example'], vi.fn()))).toThrow('ci-status requires config and project');
  const write = vi.fn();
  reply(run, { total_count: 1, jobs: [job] });
  cli.runCli(['--format', 'json', '--config', fixtureFile.path, '--project', 'example', 'ci-status', '--sha', head, '--run', '42'], write);
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'success' });
  reply({ total_count: 0, workflow_runs: [] });
  cli.runCli(['--format', 'json', '--config', fixtureFile.path, '--project', 'example', 'ci-status', '--sha', head, '--ref', 'feature'], write);
  expect(JSON.parse(write.mock.calls.at(-1)![0]).next).toMatchObject({ state: 'needs-ci', ref: 'feature', sha: head });
  for (const args of [['ci-status'], ['--config', fixtureFile.path, '--summary', 'unused', 'ci-status'],
    ['--config', fixtureFile.path, '--project', 'example', 'ci-status', 'extra']]) {
    expect(() => cli.runCli(args, write)).toThrow('ci-status requires');
  }
});

it('routes standalone CLI CI through the selected target and rejects missing selection', () => {
  const write = vi.fn();
  reply({ total_count: 0, workflow_runs: [] });
  cli.runCli(['--format', 'json', '--config', targets.path, '--project', 'alpha', 'ci-status', '--sha', head], write);
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ repository: 'example/alpha', workflow: 'alpha.yml', status: 'no-run' });
  expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/example/alpha/actions/workflows/alpha.yml/runs?head_sha=${head}&per_page=100`);
  vi.mocked(childProcess.spawnSync).mockClear();
  cli.runCli(['--format', 'json', '--config', targets.path, 'ci-status', '--sha', head], write);
  expect(JSON.parse(write.mock.calls.at(-1)![0]).repository).toBe('example/alpha');
  vi.mocked(childProcess.spawnSync).mockClear();
  expect(() => cli.runCli(['--format', 'json', '--config', targets.path, '--project', 'missing', 'ci-status', '--sha', head], write)).toThrow('identity mismatch');
  expect(childProcess.spawnSync).not.toHaveBeenCalled();
});

it('isolates identical PR and SHA observations across both configured targets', () => {
  const write = vi.fn();
  for (const project of ['alpha', 'beta']) {
    vi.mocked(childProcess.spawnSync).mockClear();
    reply({ head: { sha: head }, merge_commit_sha: null, state: 'open' }, { total_count: 0, workflow_runs: [] }, { head: { sha: head }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
    cli.runCli(['--format', 'json', '--config', targets.paths[project], '--project', project, 'ci-status', '--sha', head, '--pr', '4', '--ref', 'feature'], write);
    const observed = JSON.parse(write.mock.calls.at(-1)![0]);
    expect(observed).toMatchObject({ repository: `example/${project}`, workflow: `${project}.yml`, candidate_sha: head, pr: '4', status: 'no-run' });
    expect(observed.next.command).toContain(`--project '${project}'`);
    expect(vi.mocked(childProcess.spawnSync).mock.calls.every(call => call[1]?.some(value => value.includes(`repos/example/${project}/`)))).toBe(true);
  }
});


it.each(['skipped', 'cancelled', 'failure', 'timed_out', null])('reports required-check green through JSON CLI despite optional %s and whole-run state', conclusion => {
const optional = { ...job, id: 101, name: 'optional-job', conclusion,
  status: conclusion === null ? 'queued' : 'completed', completed_at: null };
const write = vi.fn();
reply({ ...run, status: conclusion === null ? 'in_progress' : 'completed', conclusion }, { total_count: 2, jobs: [job, optional] });
cli.runCli(['--format', 'json', '--config', fixtureFile.path, '--project', 'example', 'ci-status', '--sha', head, '--run', '42'], write);
expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'success', required_jobs: ['check'], jobs: [job, optional],
  next: { state: 'verified-green', command: null } });
});

it('requires configuration before observing hosted CI', () => {
  expect(() => cli.runCli(['ci-status', '--project', 'example', '--sha', head], () => {})).toThrow('requires i247.yaml');
});

it('names the required ref flag before dispatching', () => {
  expect(() => cli.runCli(['ci-dispatch', '--project', 'example', '--pr', '4', '--sha', head], vi.fn())).toThrow('ci-dispatch requires --ref <branch>');
});
