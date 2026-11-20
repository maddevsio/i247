import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import type { ciSnapshot } from '../../src/ci/ci.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { runGithubCommand } from '../../src/cli/github-cli.js';
import * as configFile from '../../src/config/config-file.js';
import { prCheck, publishReadiness } from '../../src/pr/pr-status.js';
import { githubFixture } from '../fixtures/github-fixture.js';
import { candidateSha, previousSha, nativeCiEvidence } from '../fixtures/fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let wire: { run: NonNullable<ReturnType<typeof ciSnapshot>['run']>; jobs: ReturnType<typeof ciSnapshot>['jobs'] };
let runs: typeof wire.run[];
beforeEach(() => {
  vi.mocked(execFileSync).mockReset();
  vi.mocked(spawnSync).mockReset();
  f = githubFixture();
  f.ciSpy.mockRestore();
  f.config.githubReadiness!.taskDefaults!.outcomes[0].source = 'ci';
  Object.assign(f.pull.head, { ref: 'feature' });
  wire = nativeCiEvidence(); runs = [wire.run];
  vi.mocked(spawnSync).mockImplementation((_command, args) => {
    const endpoint = String(args![3]);
    let payload;
    if (endpoint.includes('/workflows/')) payload = { total_count: runs.length, workflow_runs: runs };
    else if (endpoint.includes('/jobs?')) payload = { total_count: wire.jobs.length, jobs: wire.jobs };
    else payload = wire.run;
    return { status: 0, stdout: JSON.stringify(payload) } as ReturnType<typeof spawnSync>;
  });
});
const observe = () => prCheck(readinessForIssue(f.config.githubReadiness!, 8), 17, candidateSha);
const onlyCiReads = () => expect(vi.mocked(spawnSync).mock.calls.every(call => call[0] === 'gh' && call[1]?.[0] === 'api' && !call[1]?.includes('--method'))).toBe(true);

it('repeated missing-current-CI checks publish guidance but never submit duplicate CI', () => {
  runs = [];
  for (let count = 0; count < 2; count++) {
    const result = observe();
    expect(result).toMatchObject({ ready: false, ci: { state: 'needs-ci', sha: candidateSha, ref: 'feature' } });
    expect(f.pull.body).toContain('- [ ] Full CI green');
    expect(result.ci?.command).toContain(`--sha '${candidateSha}' --ref 'feature'`);
  }
  onlyCiReads();
});

it('reuses verified dispatch green across checks and PR stage changes even with another cancellation', () => {
  wire.run.event = 'workflow_dispatch';
  wire.run.run_attempt = 2; wire.jobs[0].run_attempt = 2;
  runs = [{ ...wire.run, id: 43, conclusion: 'cancelled' }, wire.run];
  observe();
  expect(observe()).toMatchObject({ ready: true, ci: { state: 'verified-green', command: null }, nativeCi: { run: { run_attempt: 2 } } });
  f.pull.draft = false;
  expect(observe().ci?.state).toBe('verified-green');
  onlyCiReads();
});

it('waits for the existing current pending run and suggests explicit retries only for failed/cancelled attempts', () => {
  wire.run.status = 'in_progress';
  wire.jobs[0].status = 'in_progress';
  for (let count = 0; count < 2; count++) expect(observe()).toMatchObject({ ready: false, ci: { state: 'wait', command: null, run: wire.run.html_url } });
  expect(f.pull.body).toContain('- [ ] Full CI green');
  wire.run.status = 'completed';
  wire.jobs[0].status = 'completed';
  for (const conclusion of ['failure', 'cancelled']) {
    wire.run.conclusion = conclusion;
    wire.jobs[0].conclusion = conclusion;
    expect(observe()).toMatchObject({ ready: false, ci: { state: conclusion === 'cancelled' ? 'cancelled' : 'manual-retry', command: asymmetric.stringContaining('i247 ci-dispatch'), inspect: asymmetric.stringContaining('--log-failed') } });
  }
  onlyCiReads();
});

it('does not accept a green named check as proof of another workflow, SHA, attempt or missing jobs', () => {
  wire.run.path = '.github/workflows/unrelated.yml';
  expect(observe()).toMatchObject({ ready: false, ci: { state: 'needs-ci' }, nativeCi: { reason: 'run_identity_mismatch' } });
  wire.run.path = '.github/workflows/check.yml';
  wire.jobs[0].run_attempt = 9;
  expect(observe().ready).toBe(false);
  wire.jobs = [];
  expect(observe()).toMatchObject({ ready: false, nativeCi: { reason: 'missing_required_jobs' } });
  wire.run.head_sha = previousSha;
  expect(observe().ci?.state).toBe('needs-ci');
  onlyCiReads();
});

it('blocks unconfigured or unavailable observation without dispatch guidance, and stops before CI on stale candidate input', () => {
  delete f.config.githubReadiness!.ciSource;
  expect(observe()).toMatchObject({ ready: false, ci: { state: 'unavailable', command: null } });
  expect(spawnSync).not.toHaveBeenCalled();
  expect(prCheck(readinessForIssue(f.config.githubReadiness!, 8), 17, previousSha)).toMatchObject({ ready: false, published: false });
  expect(spawnSync).not.toHaveBeenCalled();
});


it('reports new pending evidence after publication and reuses the completed attempt on explicit retry', () => {
  f.afterWrite(() => {
    wire.run.run_attempt = 2; wire.jobs[0].run_attempt = 2;
    wire.run.status = 'in_progress';
    wire.jobs[0].status = 'in_progress';
  });
  const result = observe();
  expect(result).toMatchObject({ ready: false, criteriaReady: false, ci: { state: 'wait', command: null } });
  expect(result.blockers.some(blocker => blocker.criterion === 'Facts changed after publication')).toBe(true);
  f.afterWrite();
  wire.run.status = 'completed';
  wire.jobs[0].status = 'completed';
  expect(observe()).toMatchObject({ ready: true, nativeCi: { run: { run_attempt: 2 } } });
  onlyCiReads();
});

it('direct publication uses verified workflow evidence even when a named check claims green', () => {
  runs = [];
  expect(publishReadiness(readinessForIssue(f.config.githubReadiness!, 8), 17, candidateSha).changed).toBe(true);
  expect(f.pull.body).toContain('- [ ] Full CI green');
  expect(f.pull.body).not.toContain('✅ passed');
  onlyCiReads();
});


it.each(['markdown', 'json'])('read-only %s status rejects foreign workflow green and unavailable CI', format => {
  const render = () => {
    const write = vi.fn<(text: string) => void>();
    vi.spyOn(configFile, 'loadConfig').mockReturnValueOnce(f.config);
    expect(runGithubCommand('pr-status', { config: 'fixture.yaml', project: 'example', pr: '17', issue: '8', format }, ['pr-status'], write)).toBeUndefined();
    return String(write.mock.calls[0][0]);
  };
  wire.run.path = '.github/workflows/another.yml';
  const foreign = render();
  expect(foreign).toContain('configured workflow: stale');
  expect(foreign).not.toContain('✅ passed');
  wire.run.path = '.github/workflows/check.yml';
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  const unavailable = render();
  expect(unavailable).toContain('configured workflow: unavailable');
  expect(unavailable).not.toContain('✅ passed');
  expect(f.calls.some(call => call.patch)).toBe(false);
  onlyCiReads();
});

it.each(['queued', 'in_progress', 'completed'])('never suggests dispatch for an existing exact-SHA %s run', status => {
  wire.run.status = status;
  wire.jobs[0].status = status;
  const result = observe();
  expect(result.ci?.command).toBeNull();
  expect(result.ci?.state).toBe(status === 'completed' ? 'verified-green' : 'wait');
  onlyCiReads();
});

it('reports an explicitly selected cancelled superseded SHA as stale rather than current failure', () => {
  wire.run.head_sha = previousSha;
  wire.run.conclusion = 'cancelled';
  expect(observe()).toMatchObject({ ready: false, nativeCi: { status: 'stale', reason: 'run_identity_mismatch' } });
  onlyCiReads();
});

it.each(['skipped', 'cancelled', null])('publishes delivery readiness from requiredChecks despite optional %s', conclusion => {
  f.config.githubReadiness!.ciSource!.requiredJobs = ['optional-job'];
  wire.run.status = conclusion === null ? 'in_progress' : 'completed';
  wire.run.conclusion = conclusion;
  wire.jobs.push({ ...wire.jobs[0], id: 101, name: 'optional-job',
    status: conclusion === null ? 'queued' : 'completed', conclusion, completed_at: null });
  observe();
  expect(observe()).toMatchObject({ ready: true, ci: { state: 'verified-green', command: null },
    nativeCi: { status: 'success', required_jobs: ['check'] } });
  onlyCiReads();
});
