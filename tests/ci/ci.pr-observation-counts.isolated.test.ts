import type { BodyState } from '../../src/publication/github-body.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
import { ciSnapshot } from '../../src/ci/ci.js';
import { spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubFixture } from '../fixtures/github-fixture.js';
import { candidateSha, previousSha, nativeCiEvidence } from '../fixtures/fixture.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { confirmPrCheck, observeCi, publishReadiness, prCheck } from '../../src/pr/pr-status.js';

afterEach(() => vi.restoreAllMocks());

function ciFixture() {
  const fixture = githubFixture();
  const readiness = readinessForIssue(fixture.config.githubReadiness!, 8);
  readiness.outcomes[0].source = 'ci';
  readiness.ciSource = { repository: 'maddevsio/i247', workflow: 'check.yml', requiredJobs: ['check'] };
  return { ...fixture, readiness };
}

it('records bounded observations and uses one observation and a pull readback across publication and retries', () => {
  const fixture = ciFixture(); fixture.ciSpy.mockRestore();
  const config = fixture.readiness;
  const evidence = nativeCiEvidence();
  const attempt = 1;
  let requests: string[] = [];
  vi.mocked(spawnSync).mockImplementation((_command, args) => {
    const path = String(args!.filter(value => value !== '--include').at(-1)); requests.push(path);
    const run = { ...evidence.run, run_attempt: attempt };
    let value;
    if (path.includes('/workflows/')) value = { total_count: 1, workflow_runs: [run] };
    else if (path.includes('/jobs?')) value = { total_count: 1, jobs: [{ ...evidence.jobs[0], run_attempt: attempt }] };
    else value = run;
    return { status: 0, stdout: JSON.stringify(value) } as never;
  });
  const measure = (action: () => void) => { fixture.calls.length = 0; requests = []; action(); return fixture.calls.length + requests.length; };
  expect(measure(() => { expect(ciSnapshot({ ciSource: config.ciSource }, { sha: candidateSha }).status).toBe('success'); })).toBe(3);
  expect(measure(() => { const facts = observePr(config, 17); observeCi(config, facts); })).toBe(10);
  expect(measure(() => { expect(publishReadiness(config, 17).changed).toBe(true); })).toBe(14);
  expect(requests.filter(path => path.includes('/jobs?'))).toHaveLength(1);
  expect(measure(() => { expect(publishReadiness(config, 17).changed).toBe(false); })).toBe(12);
  expect(requests.filter(path => path.includes('/jobs?'))).toHaveLength(1);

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
    if (!(!patch && endpoint.endsWith('/pulls/17'))) {
      return;
    }

    reads++;
    f.pull.merge_commit_sha = reads % 2 ? candidateSha : previousSha;
    f.checks.reverse(); f.reviews.reverse();
  });
  expect(publishReadiness(config, 17).changed).toBe(true);
  expect(publishReadiness(config, 17).changed).toBe(false);
  expect(f.calls.filter(c => c.patch)).toHaveLength(1);
});

it.each(['head', 'pull', 'merge', 'base'] as const)('rejects changed %s in the publication readback', field => {
  const f = ciFixture();
  const config = f.readiness;
  if (field === 'merge') f.pull.merged = true;
  let reads = 0;
  f.hook((endpoint, patch) => {
    if (!(!patch && endpoint.endsWith('/pulls/17') && ++reads === 2)) {
      return;
    }

    if (field === 'base') f.pull.base.sha = previousSha;
    if (field === 'head') f.pull.head.sha = previousSha;
    if (field === 'pull') f.pull.draft = false;
    if (field === 'merge') f.pull.merge_commit_sha = previousSha;
  });
  expect(() => publishReadiness(config, 17)).toThrow('Publication readback mismatch');
  expect(f.calls.filter(c => c.patch)).toHaveLength(1);
});

it('only workflow_runs order changes: publication must pass', () => {
  const f = ciFixture(); f.ciSpy.mockRestore();
  const config = f.readiness;
  const e = nativeCiEvidence();
  const runs = [42, 43].map(id => ({ ...e.run, id, html_url: `https://github.com/run/${id}` }));
  let lists = 0;
  vi.mocked(spawnSync).mockImplementation((_cmd, args) => {
    const path = String(args!.filter(value => value !== '--include').at(-1));
    const id = Number(/\/runs\/(\d+)/.exec(path)?.[1]);
    let value;
    if (path.includes('/workflows/')) value = { total_count: 2, workflow_runs: ++lists % 2 ? runs : [...runs].reverse() };
    else if (path.includes('/jobs?')) value = { total_count: 2, jobs: [101, 100].map(offset => ({ ...e.jobs[0], id: id + offset, run_id: id, html_url: `https://github.com/job/${id + offset}` })) };
    else value = runs.find(run => run.id === id);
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

// Both publishers must tolerate GitHub integration/label updates after their PATCH.
it.each(['publication', 'confirmation'] as const)('confirms %s despite volatile PR readback changes', stage => {
  const f = ciFixture();
  const checked = prCheck(f.readiness, 17);
  const metadata = f.state();
  metadata.progress = updatedReport(metadata);
  f.pull.body = stage === 'publication' ? 'Updated prose' : f.pull.body;
  f.afterWrite(endpoint => {
    if (endpoint.endsWith('/pulls/17')) Object.assign(f.pull, {
      mergeable: null, mergeable_state: 'unknown', labels: [{ name: 'external-label' }],
    });
  });
  const publish = () => stage === 'publication' ? publishReadiness(f.readiness, 17) : confirmPrCheck(f.readiness, 17, checked, metadata);
  expect(publish()).toMatchObject({ changed: true, head: candidateSha });
  expect(f.pull).toMatchObject({ mergeable: null, mergeable_state: 'unknown', labels: [{ name: 'external-label' }] });
});

it.each(['head', 'ref', 'base', 'state', 'draft', 'merged', 'merge', 'body'] as const)('rejects changed %s in confirmation readback', field => {
  const f = ciFixture();
  if (field === 'merge') f.pull.merged = true;
  const checked = prCheck(f.readiness, 17);
  const metadata = f.state();
  metadata.progress = updatedReport(metadata);
  f.afterWrite(endpoint => {
    if (!endpoint.endsWith('/pulls/17')) return;
    if (field === 'head') f.pull.head.sha = previousSha;
    if (field === 'ref') f.pull.head.ref = 'another-branch';
    if (field === 'base') f.pull.base.sha = previousSha;
    if (field === 'state') f.pull.state = 'closed';
    if (field === 'draft') f.pull.draft = false;
    if (field === 'merged') f.pull.merged = true;
    if (field === 'merge') f.pull.merge_commit_sha = previousSha;
    if (field === 'body') f.pull.body = 'Concurrent edit';
  });
  expect(() => confirmPrCheck(f.readiness, 17, checked, metadata)).toThrow('Confirmed candidate changed');
  expect(f.calls.filter(c => c.patch)).toHaveLength(2);
});

function updatedReport(state: BodyState): NonNullable<BodyState['progress']> {
  const owner = state.assignment!;
  return { sha: candidateSha, reason: 'Updated current result', next: 'Review', trigger: 'Result', evidence: [], slices: [], at: state.updatedAt,
    assignmentId: owner.id, role: owner.role, sessionId: owner.sessionId, requirementsHash: state.requirements.hash, workCycle: owner.workCycle };
}
