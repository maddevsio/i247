import { job, observe, reply, run, targets } from '../fixtures/ci-fixture.js';
import * as childProcess from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { ciNext, ciSnapshot } from '../../src/ci/ci.js';
import * as cli from '../../src/cli/cli.js';
import { scopedConfigFile, configuration as config, candidateSha as head, previousSha as merge } from '../fixtures/fixture.js';
import { showCliCi } from '../../src/cli/ci.js';
import { cliInput } from '../../src/cli/input.js';
import * as configFile from '../../src/config/file.js';

const fixtureFile = scopedConfigFile();


it('suggests explicit exact-ref/SHA commands without executing them and distinguishes cancellation from source failure', () => {
  for (const conclusion of ['failure', 'cancelled']) {
    const result = observe({ conclusion }, [{ ...job, conclusion }]);
    const next = ciNext(result, 'feature', '4');
    expect(next).toMatchObject({ state: conclusion === 'cancelled' ? 'cancelled' : 'manual-retry', command: `i247 ci-dispatch --pr '4' --sha '${head}' --ref 'feature'` });
    expect(next.inspect).toContain('--log-failed');
  }
  reply({ total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] });
  const missing = ciSnapshot(config(), { project: 'example', sha: head });
  const suggestion = ciNext(missing, "feat/a'$(id)", '4');
  expect(suggestion).toMatchObject({ state: 'needs-ci', sha: head, ref: "feat/a'$(id)", inspect: null });
  expect(suggestion.command).toContain(`i247 ci-dispatch --pr '4' --sha '${head}'`);
  expect(suggestion.command).toContain("--ref 'feat/a'\\''$(id)'");
  expect(suggestion.ref_url).toContain('feat%2Fa');
  expect(ciNext(missing, '')).toMatchObject({ state: 'unavailable', command: null, ref_url: null });
  reply({ ...run, head_sha: merge });
  expect(ciNext(ciSnapshot(config(), { project: 'example', sha: head, run: '42' }), 'feature').state).toBe('needs-ci');
  vi.mocked(childProcess.spawnSync).mockReturnValueOnce({ status: 1 } as ReturnType<typeof childProcess.spawnSync>);
  expect(ciNext(ciSnapshot(config(), { project: 'example', sha: head }), 'feature')).toMatchObject({ state: 'unavailable', command: null });
});


it('binds optional PR context to exact HEAD and generates its dispatch identity through the CLI', async () => {
  const pull = { head: { sha: head }, merge_commit_sha: null, state: 'closed' };
  reply(pull, run, { total_count: 1, jobs: [job] });
  expect(ciSnapshot(config(), { project: 'example', sha: head, pr: '4', run: '42' })).toMatchObject({ status: 'success', identity: 'head', pr: '4', tested_sha: head });
  reply({ ...pull, head: { sha: merge } });
  expect(ciSnapshot(config(), { project: 'example', sha: head, pr: '4' })).toMatchObject({ status: 'stale', reason: 'pr_identity_changed' });
  const write = vi.fn<(text: string) => void>();
  reply({ ...pull, state: 'open' }, { total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] }, { head: { sha: head }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
  await cli.runCli(['--format', 'json', '--config', fixtureFile.path, 'ci-status', '--sha', head, '--pr', '4', '--ref', 'feature'], write);
  const observed: unknown = JSON.parse(write.mock.calls[0][0]);
  expect(observed).toHaveProperty('brief.identity', 'PR #4 · aaaaaaa');
  expect(observed).toHaveProperty('next.command', expect.stringContaining("--pr '4'"));
});


it('exposes a DB-free JSON CLI and rejects invalid invocation', async () => {
  expect(() => showCliCi(cliInput(['ci-status'], vi.fn()))).toThrow('ci-status requires config and project');
  const write = vi.fn<(text: string) => void>();
  reply(run, { total_count: 1, jobs: [job] });
  await cli.runCli(['--format', 'json', '--config', fixtureFile.path, 'ci-status', '--sha', head, '--run', '42'], write);
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'success' });
  reply({ total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] });
  await cli.runCli(['--format', 'json', '--config', fixtureFile.path, 'ci-status', '--sha', head, '--ref', 'feature'], write);
  expect(JSON.parse(write.mock.calls.at(-1)![0])).toMatchObject({ next: { state: 'needs-ci', ref: 'feature', sha: head } });
  expect(() => cli.runCli(['ci-status'], write)).toThrow('Usage: i247 ci-status --pr N');
  for (const args of [['--config', fixtureFile.path, '--summary', 'unused', 'ci-status', '--sha', head],
    ['--config', fixtureFile.path, 'ci-status', '--sha', head, 'extra']]) {
    expect(() => cli.runCli(args, write)).toThrow('ci-status requires');
  }
});

it('derives omitted PR head and branch independently and preserves an explicit mismatched SHA', async () => {
  const write = vi.fn<(text: string) => void>();
  const pull = { head: { sha: head, ref: 'live-feature' }, merge_commit_sha: null, state: 'open' };
  const args = ['--format', 'json', '--config', fixtureFile.path, 'ci-status', '--pr', '4'];
  for (const identity of [[], ['--sha', head], ['--ref', 'selected-feature']]) {
    reply(pull, pull, { total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] }, { ...pull, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
    await cli.runCli([...args, ...identity], write);
    const result: unknown = JSON.parse(write.mock.calls.at(-1)![0]);
    expect(result).toMatchObject({ candidate_sha: head, status: 'no-run', next: { state: 'needs-ci', ref: identity[0] === '--ref' ? 'selected-feature' : 'live-feature' } });
    expect(result).toHaveProperty('next.command', expect.stringContaining(`--sha '${head}'`));
  }
  reply(pull, pull);
  await cli.runCli([...args, '--sha', merge], write);
  expect(JSON.parse(write.mock.calls.at(-1)![0])).toMatchObject({ candidate_sha: merge, status: 'stale', reason: 'pr_identity_changed' });
  reply({ head: { sha: 'partial' } });
  await expect(async () => { await cli.runCli(args, write); }).rejects.toThrow('could not resolve a full head SHA and ref for PR #4');
});

it('requires a configured CI source to look up a PR while preserving explicit observations', async () => {
  const settings = config();
  delete settings.githubReadiness!.ciSource;
  const loader = vi.spyOn(configFile, 'loadConfig').mockReturnValue(settings);
  const write = vi.fn<(text: string) => void>();
  const args = ['--format', 'json', '--config', fixtureFile.path, 'ci-status', '--pr', '4'];
  try {
    await expect(async () => { await cli.runCli(args, write); }).rejects.toThrow('needs a configured CI source');
    delete settings.githubReadiness;
    await cli.runCli([...args, '--sha', head], write);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ candidate_sha: head, status: 'unavailable', reason: 'unconfigured' });
  } finally { loader.mockRestore(); }
});

it('routes standalone CLI CI through the selected target and rejects missing selection', async () => {
  const write = vi.fn<(text: string) => void>();
  reply({ total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] });
  await cli.runCli(['--format', 'json', '--config', targets.path, 'ci-status', '--sha', head], write);
  expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ repository: 'example/alpha', workflow: 'alpha.yml', status: 'no-run' });
  expect(vi.mocked(childProcess.spawnSync).mock.calls[0][1]).toContain(`repos/example/alpha/actions/workflows/alpha.yml/runs?head_sha=${head}&per_page=100`);
  vi.mocked(childProcess.spawnSync).mockClear();
  await cli.runCli(['--format', 'json', '--config', targets.path, 'ci-status', '--sha', head], write);
  expect(JSON.parse(write.mock.calls.at(-1)![0]) as unknown).toHaveProperty('repository', 'example/alpha');
  vi.mocked(childProcess.spawnSync).mockClear();
  expect(() => cli.runCli(['--format', 'json', '--config', targets.path, '--project', 'missing', 'ci-status', '--sha', head], write)).toThrow("Unknown option '--project'");
  expect(childProcess.spawnSync).not.toHaveBeenCalled();
});

it('isolates identical PR and SHA observations across both configured targets', async () => {
  const write = vi.fn<(text: string) => void>();
  for (const project of ['alpha', 'beta']) {
    vi.mocked(childProcess.spawnSync).mockClear();
    reply({ head: { sha: head }, merge_commit_sha: null, state: 'open' }, { total_count: 0, workflow_runs: [] }, { total_count: 0, workflow_runs: [] }, { head: { sha: head }, base: { ref: 'main' }, mergeable: true }, { behind_by: 0 });
    await cli.runCli(['--format', 'json', '--config', targets.paths[project], 'ci-status', '--sha', head, '--pr', '4', '--ref', 'feature'], write);
    const observed: unknown = JSON.parse(write.mock.calls.at(-1)![0]);
    expect(observed).toMatchObject({ repository: `example/${project}`, workflow: `${project}.yml`, candidate_sha: head, pr: '4', status: 'no-run' });
    expect(observed).toHaveProperty('next.command', expect.stringContaining(`--config '${targets.paths[project]}'`));
    expect(vi.mocked(childProcess.spawnSync).mock.calls.every(call => call[1]?.some(value => value.includes(`repos/example/${project}/`)))).toBe(true);
  }
});


it.each(['skipped', 'cancelled', 'failure', 'timed_out', null])('reports required-check green through JSON CLI despite optional %s and whole-run state', async conclusion => {
const optional = { ...job, id: 101, name: 'optional-job', conclusion,
  status: conclusion === null ? 'queued' : 'completed', completed_at: null };
const write = vi.fn<(text: string) => void>();
reply({ ...run, status: conclusion === null ? 'in_progress' : 'completed', conclusion }, { total_count: 2, jobs: [job, optional] });
await cli.runCli(['--format', 'json', '--config', fixtureFile.path, 'ci-status', '--sha', head, '--run', '42'], write);
expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({ status: 'success', required_jobs: ['check'], jobs: [job, optional],
  next: { state: 'verified-green', command: null } });
});

it('requires configuration before observing hosted CI', () => {
  expect(() => cli.runCli(['ci-status', '--sha', head], () => {})).toThrow('requires i247.yaml');
});

it('names the required ref flag before dispatching', () => {
  expect(() => cli.runCli(['ci-dispatch', '--pr', '4', '--sha', head], vi.fn())).toThrow('ci-dispatch requires --ref <branch>');
});
