import { execFileSync, spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubFixture } from './github-fixture.js';
import { candidateSha, previousSha, nativeCiEvidence } from './fixture.js';
import { observePr, readinessForIssue } from '../src/pr-observation.js';
import { observeCi, publishReadiness, prCheck } from '../src/pr-status.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

function ciFixture() {
  const fixture = githubFixture();
  const readiness = readinessForIssue(fixture.config.projects.sample.githubReadiness!, 8);
  readiness.outcomes[0].source = 'ci';
  readiness.ciSource = { repository: 'maddevsio/project-24-7', workflow: 'check.yml', requiredJobs: ['check'] };
  return { ...fixture, readiness };
}

it('records bounded observations and retains fresh guards across publication and retries', () => {
  const fixture = ciFixture(); fixture.ciSpy.mockRestore();
  const config = fixture.readiness;
  const evidence = nativeCiEvidence();
  let attempt = 1;
  let requests: string[] = [];
  vi.mocked(spawnSync).mockImplementation((_command, args) => {
    const path = String(args!.at(-1)); requests.push(path);
    const run = { ...evidence.run, run_attempt: attempt };
    const value = path.includes('/workflows/') ? { total_count: 1, workflow_runs: [run] }
      : path.includes('/jobs?') ? { total_count: 1, jobs: [{ ...evidence.jobs[0], run_attempt: attempt }] } : run;
    return { status: 0, stdout: JSON.stringify(value) } as never;
  });
  const measure = (action: () => void) => { fixture.calls.length = 0; requests = []; action(); return fixture.calls.length + requests.length; };
  expect(measure(() => { const facts = observePr(config, 17); observeCi(config, facts); })).toBe(8);
  expect(measure(() => { expect(publishReadiness(config, 17).changed).toBe(true); })).toBe(23);
  expect(requests.filter(path => path.includes('/jobs?'))).toHaveLength(1);
  expect(measure(() => { expect(publishReadiness(config, 17).changed).toBe(false); })).toBe(17);
  expect(requests.filter(path => path.includes('/jobs?'))).toHaveLength(1);
  let pulls = 0;
  fixture.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++pulls === 2) fixture.pull.body = 'Concurrent edit'; });
  expect(measure(() => { expect(() => publishReadiness(config, 17)).toThrow('facts changed'); })).toBe(17);
  expect(fixture.calls.some(call => call.patch)).toBe(false);
  fixture.hook(); fixture.pull.body = 'Human context';
  pulls = 0;
  fixture.hook((endpoint, patch) => { if (!patch && endpoint.endsWith('/pulls/17') && ++pulls === 2) attempt = 2; });
  expect(() => publishReadiness(config, 17)).toThrow('facts changed');
  expect(requests.filter(path => path.includes('/attempts/2/jobs'))).toHaveLength(1);
  expect(fixture.calls.some(call => call.patch)).toBe(false);
});

it('publishes and reads back despite reordered native sets, synthetic merge SHA and CI telemetry', () => {
  const f = ciFixture();
  const config = f.readiness;
  f.checks.push({ ...f.checks[0], id: 2 });
  f.reviews.push(...[1, 2].map(id => ({ id, commit_id: candidateSha, state: 'APPROVED', user: { login: `reviewer${id}` }, html_url: `https://github.com/review/${id}` })));
  let reads = 0;
  f.ciSpy.mockImplementation(() => {
    const ci = nativeCiEvidence();
    ci.observed_at = new Date(reads * 1000).toISOString();
    ci.run.updated_at = ci.observed_at;
    ci.jobs[0].runner_name = `runner${reads}`;
    ci.jobs[0].labels = [`label${reads}`];
    ci.jobs.push({ ...ci.jobs[0], id: 101, html_url: 'https://github.com/job/101' });
    if (reads % 2 === 0) ci.jobs.reverse();
    return ci;
  });
  f.hook((endpoint, patch) => {
    if (!patch && endpoint.endsWith('/pulls/17')) {
      reads++;
      f.pull.merge_commit_sha = reads % 2 ? candidateSha : previousSha;
      f.checks.reverse(); f.reviews.reverse();
    }
  });
  expect(publishReadiness(config, 17).changed).toBe(true);
  expect(publishReadiness(config, 17).changed).toBe(false);
  expect(f.calls.filter(c => c.patch)).toHaveLength(1);
});

it.each(['head', 'checks', 'reviews', 'issue', 'pull', 'ci', 'merge', 'base', 'behind'] as const)('rejects changed %s with a named fact before writing', field => {
  const f = ciFixture();
  const config = f.readiness;
  if (field === 'merge') f.pull.merged = true;
  let reads = 0;
  f.hook((endpoint, patch) => {
    if (!patch && endpoint.endsWith('/pulls/17') && ++reads === 2) {
      if (field === 'base') f.pull.base.sha = previousSha;
      if (field === 'behind') {
        const original = vi.mocked(execFileSync).getMockImplementation()!;
        vi.mocked(execFileSync).mockImplementation((...args) => String(args[1]?.[1]).includes('/compare/') ? JSON.stringify({ behind_by: 1 }) : original(...args));
      }
      if (field === 'head') f.pull.head.sha = previousSha;
      if (field === 'checks') f.checks.push({ ...f.checks[0], id: 2 });
      if (field === 'reviews') f.reviews.push({ id: 3, commit_id: candidateSha, state: 'CHANGES_REQUESTED', user: { login: 'reviewer' }, html_url: 'https://github.com/review/3' });
      if (field === 'issue') f.issues.get(8)!.body += '\nChanged requirements';
      if (field === 'pull') f.pull.draft = false;
      if (field === 'ci') f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), status: 'pending', run: null });
      if (field === 'merge') f.pull.merge_commit_sha = previousSha;
    }
  });
  expect(() => publishReadiness(config, 17)).toThrow(`publication: ${field === 'merge' ? 'merge_commit_sha' : field === 'pull' ? 'draft' : field}`);
  expect(f.calls.some(c => c.patch)).toBe(false);
});

it('only workflow_runs order changes: publication must pass', () => {
  const f = ciFixture(); f.ciSpy.mockRestore();
  const config = f.readiness;
  const e = nativeCiEvidence();
  const runs = [42, 43].map(id => ({ ...e.run, id, html_url: `https://github.com/run/${id}` }));
  let lists = 0;
  vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
    const path = String(args!.at(-1));
    const id = Number(/\/runs\/(\d+)/.exec(path)?.[1]);
    const value = path.includes('/workflows/') ? { total_count: 2, workflow_runs: ++lists % 2 ? runs : [...runs].reverse() }
      : path.includes('/jobs?') ? { total_count: 2, jobs: [101, 100].map(offset => ({ ...e.jobs[0], id: id + offset, run_id: id, html_url: `https://github.com/job/${id + offset}` })) }
      : runs.find(run => run.id === id);
    return { status: 0, stdout: JSON.stringify(value) } as never;
  });
  expect(publishReadiness(config, 17).changed).toBe(true);
  const result = prCheck(config, 17);
  expect(result).toMatchObject({ ready: true, changed: false, nativeCi: { run: { id: 43 } } });
  expect(result.nativeCi!.jobs.map(job => job.id)).toEqual([143, 144]);
});
it('only job order changes: repeated publication should be read-only', () => {
  const f = ciFixture();
  const config = f.readiness;
  let reversed = false;
  f.ciSpy.mockImplementation(() => {
    const e = nativeCiEvidence();
    e.jobs.push({ ...e.jobs[0], id: 101, html_url: 'https://github.com/job/101' });
    if(reversed) e.jobs.reverse();
    return e;
  });
  expect(publishReadiness(config, 17).changed).toBe(true);
  expect(prCheck(config, 17).ready).toBe(true);
  reversed = true;
  const result = prCheck(config, 17);
  expect(result).toMatchObject({ ready: true, changed: false, published: true, blockers: [] });
  expect(f.calls.filter(call => call.patch)).toHaveLength(1);
});
