import { execFileSync, spawnSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { prCheck, publishReadiness } from '../src/pr-status.js';
import { githubFixture } from './github-fixture.js';
import { candidateSha, previousSha, nativeCiEvidence } from './fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
let wire: ReturnType<typeof nativeCiEvidence>;
let runs: typeof wire.run[];
beforeEach(() => {
  vi.mocked(execFileSync).mockReset();
  vi.mocked(spawnSync).mockReset();
  f = githubFixture();
  f.ciSpy.mockRestore();
  f.config.projects.sample.githubReadiness!.outcomes[0].source = 'ci';
  Object.assign(f.pull.head, { ref: 'feature' });
  wire = nativeCiEvidence(); runs = [wire.run];
  vi.mocked(spawnSync).mockImplementation((_command, args) => {
    const endpoint = String(args![3]);
    const payload = endpoint.includes('/workflows/') ? { total_count: runs.length, workflow_runs: runs }
      : endpoint.includes('/jobs?') ? { total_count: wire.jobs.length, jobs: wire.jobs } : wire.run;
    return { status: 0, stdout: JSON.stringify(payload) } as ReturnType<typeof spawnSync>;
  });
});
const observe = () => prCheck(f.config.projects.sample.githubReadiness!, 17, candidateSha);
const onlyCiReads = () => expect(vi.mocked(spawnSync).mock.calls.every(call => call[0] === 'gh' && call[1]?.[0] === 'api' && !call[1]?.includes('--method'))).toBe(true);

it('repeated missing-current-CI checks publish guidance but never submit duplicate CI', () => {
  runs = [];
  for (let count = 0; count < 2; count++) {
    const result = observe();
    expect(result).toMatchObject({ ready: false, ci: { state: 'needs-ci', sha: candidateSha, ref: 'feature' } });
    expect(result.ci?.command).toContain(`--ref 'feature' --field expected_sha='${candidateSha}'`);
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
  for (let count = 0; count < 2; count++) expect(observe()).toMatchObject({ ready: false, ci: { state: 'wait', command: null, run: wire.run.html_url } });
  wire.run.status = 'completed';
  for (const conclusion of ['failure', 'cancelled']) {
    wire.run.conclusion = conclusion;
    expect(observe()).toMatchObject({ ready: false, ci: { state: 'manual-retry', command: expect.stringContaining('gh run rerun 42'), inspect: expect.stringContaining('--log-failed') } });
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
  delete f.config.projects.sample.githubReadiness!.ciSource;
  expect(observe()).toMatchObject({ ready: false, ci: { state: 'unavailable', command: null } });
  expect(spawnSync).not.toHaveBeenCalled();
  expect(prCheck(f.config.projects.sample.githubReadiness!, 17, previousSha)).toMatchObject({ ready: false, published: false });
  expect(spawnSync).not.toHaveBeenCalled();
});


it('aborts before publishing if the current Actions attempt changes during preflight', () => {
  let reads = 0;
  f.hook((endpoint, patch) => {
    if (endpoint.endsWith('/pulls/17') && !patch && ++reads === 3) {
      wire.run.run_attempt = 2; wire.jobs[0].run_attempt = 2;
      wire.run.status = 'in_progress';
    }
  });
  expect(() => observe()).toThrow('facts changed before publication');
  expect(f.calls.some(call => call.patch)).toBe(false);
  onlyCiReads();
});

it('reports new pending evidence after publication and reuses the completed attempt on explicit retry', () => {
  f.afterWrite(() => {
    wire.run.run_attempt = 2; wire.jobs[0].run_attempt = 2;
    wire.run.status = 'in_progress';
  });
  const result = observe();
  expect(result).toMatchObject({ ready: false, criteriaReady: false, ci: { state: 'wait', command: null } });
  expect(result.blockers.some(blocker => blocker.criterion === 'Facts changed after publication')).toBe(true);
  f.afterWrite();
  wire.run.status = 'completed';
  expect(observe()).toMatchObject({ ready: true, nativeCi: { run: { run_attempt: 2 } } });
  onlyCiReads();
});

it('direct publication uses verified workflow evidence even when a named check claims green', () => {
  runs = [];
  expect(publishReadiness(f.config.projects.sample.githubReadiness!, 17, candidateSha).changed).toBe(true);
  expect(f.pull.body).toContain('configured workflow: no-run');
  expect(f.pull.body).not.toContain('✅ passed');
  onlyCiReads();
});
