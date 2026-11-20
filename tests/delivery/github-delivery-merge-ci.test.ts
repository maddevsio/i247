import { verifyDeliveryFreshness } from '../../src/delivery/delivery-freshness.js';
import { withGithubCommand, commandAccounting } from '../../src/github/github-accounting.js';
import { lintOwnedQuery } from '../fixtures/graphql-query-policy.js';
import { graphqlBudget } from '../../src/github/github-query-budget.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as progress from '../../src/platform/command-progress.js';
import { githubProgressCounters } from '../../src/github/github-progress.js';
import { prepareConcurrent, retainedMerge } from '../fixtures/delivery-merge-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
it.each([false, true])('verifies the recorded lowercase event in four requests/two rounds (base run=%s)', onBase => {
  const fixture = prepareConcurrent(onBase);
  const suites = onBase ? fixture.data.repository.defaultBranchRef.target.checkSuites : fixture.data.repository.pullRequest.commits.nodes[0].commit.checkSuites;
  expect(suites.nodes[0].workflowRun.event).toBe('workflow_dispatch');
  const lines: string[] = [];
  assertBudget('delivery merge-result readiness snapshot', () => progress.withPhaseProgress('deliver', () => {
    progress.commandPhase('readiness');
    const result = fixture.snapshot();
    expect(result.ci).toMatchObject({ status: 'success', candidate_sha: fixture.f.pull.head.sha, tested_sha: retainedMerge, base_sha: fixture.f.pull.base.sha, identity: 'merge-result', pr: '17' });
  }, { clock: () => fixture.rounds() * 1000, counters: githubProgressCounters, write: line => { lines.push(line); } }));
  expect(lines).toContain('deliver: readiness 2.0s; calls 4, writes 0, points 1\n');
  expect(fixture.rounds()).toBe(2);
  expect(fixture.f.ciSpy).not.toHaveBeenCalled();
  expect(fixture.data.repository.refs.nodes).toEqual([]);
});

it.each(['missing-ref', 'other-ref', 'different-ref', 'commit-sha', 'parents', 'swapped', 'base', 'head', 'jobs', 'no-jobs', 'pending', 'attempt', 'status', 'missing-reply', 'json', 'timeout'])('falls back to the safe reader on %s disagreement', failure => {
  const fixture = prepareConcurrent();
  corruptReplies(fixture.replies, failure);
  if (failure === 'pending') fixture.data.repository.pullRequest.commits.nodes[0].commit.checkSuites.nodes[0].checkRuns.nodes[0].status = 'IN_PROGRESS';
  if (failure === 'timeout') vi.mocked(child.execFileSync).mockImplementationOnce(() => JSON.stringify({ data: fixture.data })).mockImplementationOnce(() => { throw new Error('timeout'); });
  const legacy = { ...nativeCiEvidence(), tested_sha: 'e'.repeat(40), status: 'success' as const };
  fixture.f.ciSpy.mockReturnValue(legacy);
  expect(fixture.snapshot().ci).toBe(legacy);
  expect(fixture.f.ciSpy).toHaveBeenCalledWith(fixture.settings(), { sha: fixture.f.pull.head.sha, pr: '17' });
});

function corruptReplies(replies: ReturnType<typeof prepareConcurrent>['replies'], failure: string) {
  const refs = JSON.parse(replies[0].stdout), commit = JSON.parse(replies[1].stdout), jobs = JSON.parse(replies[2].stdout);
  if (failure === 'missing-ref') refs.length = 0;
  if (failure === 'other-ref') refs[0].ref = 'refs/i247/merge-result/pr-999/other';
  if (failure === 'different-ref') refs[0].object.sha = 'e'.repeat(40);
  if (failure === 'commit-sha') commit.sha = 'e'.repeat(40);
  if (failure === 'parents') commit.parents.pop();
  if (failure === 'swapped') commit.parents.reverse();
  if (failure === 'base') commit.parents[0].sha = 'e'.repeat(40);
  if (failure === 'head') commit.parents[1].sha = 'e'.repeat(40);
  if (failure === 'jobs') jobs.jobs = [];
  if (failure === 'attempt') jobs.jobs[0].run_attempt++;
  replies.forEach((reply, index) => { reply.stdout = JSON.stringify([refs, commit, jobs][index]); });
  if (failure === 'status') replies[0].status = 1;
  if (failure === 'json') replies[0].stdout = 'invalid JSON';
  if (failure === 'no-jobs') replies[2].stdout = 'null';
  if (failure === 'missing-reply') replies.pop();
}

it.each(['ref', 'closed', 'conflict', 'title', 'id', 'event', 'app', 'no-app', 'run', 'workflow', 'wrong-title', 'unconfigured', 'duplicate', 'pagination', 'schema', 'missing-merge'])('keeps %s snapshot uncertainty on the legacy path', failure => {
  const fixture = prepareConcurrent(), pull = fixture.data.repository.pullRequest;
  corruptClaim(fixture.data, failure);
  if (failure === 'ref') pull.baseRefName = 'other';
  if (failure === 'closed') pull.state = 'CLOSED';
  if (failure === 'conflict') pull.mergeable = 'CONFLICTING';
  if (failure === 'unconfigured') delete fixture.f.config.githubReadiness!.ciSource;
  expect(fixture.snapshot().ci?.status).toBe('success');
  expect(fixture.f.ciSpy).toHaveBeenCalled();
});

function corruptClaim(data: ReturnType<typeof prepareConcurrent>['data'], failure: string) {
  const suites = data.repository.pullRequest.commits.nodes[0].commit.checkSuites;
  const run = suites.nodes[0].workflowRun;
  if (failure === 'title') Object.assign(run, { displayTitle: 'unrelated' });
  if (failure === 'wrong-title') Object.assign(run, { displayTitle: run.displayTitle.replace('PR #17', 'PR #999') });
  if (failure === 'no-app') {
    Object.assign(suites.nodes[0], { app: null });
    Object.assign(data.repository.defaultBranchRef.target, { checkSuites: structuredClone(suites) });
    suites.nodes = [];
  }
  if (failure === 'missing-merge') Object.assign(run, { displayTitle: 'PR #17 · Checks' });
  if (failure === 'id') run.url = 'https://example.com/unknown';
  if (failure === 'event') run.event = 'push';
  if (failure === 'workflow') run.file.path = 'other';
  if (failure === 'app') suites.nodes[0].app.slug = 'other';
  if (failure === 'run') Object.assign(suites.nodes[0], { workflowRun: null });
  if (failure === 'duplicate') suites.nodes.push(suites.nodes[0]);
  if (failure === 'pagination') data.repository.defaultBranchRef.target.checkSuites.pageInfo.hasNextPage = true;
  if (failure === 'schema') Object.assign(run, { runAttempt: null });
}

it('propagates rate-limit refusals from concurrent admissions', () => {
  const fixture = prepareConcurrent();
  vi.mocked(child.execFileSync).mockImplementationOnce(() => JSON.stringify({ data: fixture.data })).mockImplementationOnce(() => { throw new VerbRefusal('rate limited'); });
  expect(fixture.snapshot).toThrow('rate limited');
  expect(fixture.f.ciSpy).not.toHaveBeenCalled();
});

it.each(['workflow', 'rename', 'pagination', 'safe'])('retains file preflight for %s paths', kind => {
  const fixture = prepareConcurrent(), { data } = fixture;
  Object.assign(data.repository.pullRequest.files, { nodes: [{ path: kind === 'workflow' ? '.github/workflows/check.yml' : 'src/file.ts', changeType: kind === 'rename' ? 'RENAMED' : 'MODIFIED' }], pageInfo: { hasNextPage: kind === 'pagination' } });
  expect(fixture.snapshot().workflowSafe).toBe(kind === 'safe');
});


it('keeps legacy full-title evidence in the same two-round budget', () => {
  const f = prepareConcurrent(false, false);
  assertBudget('delivery merge-result readiness snapshot', () => expect(f.snapshot().ci?.status).toBe('success'));
  expect(f.rounds()).toBe(2);
});

it.each(['missing', 'truncated', 'duplicate', 'malformed', 'pr', 'head', 'base', 'merge', 'rest-step', 'rest-missing'])('falls back on %s identity-step doubt, including full-SHA prefix collisions', failure => {
  const f = prepareConcurrent();
  const check = f.data.repository.pullRequest.commits.nodes[0].commit.checkSuites.nodes[0].checkRuns.nodes[0];
  const steps = check.steps!;
  const collide = (sha: string) => sha.slice(0, 39) + 'e';
  if (failure === 'missing') check.steps = undefined;
  if (failure === 'truncated') steps.pageInfo.hasNextPage = true;
  if (failure === 'duplicate') steps.nodes.push(steps.nodes[0]);
  if (failure === 'malformed') steps.nodes[0].name = 'Verify candidate identity · invalid';
  if (failure === 'pr') steps.nodes[0].name = steps.nodes[0].name.replace('PR #17', 'PR #18');
  for (const [field, sha] of [['head', f.f.pull.head.sha], ['base', f.f.pull.base.sha], ['merge', retainedMerge]]) {
    if (failure === field) steps.nodes[0].name = steps.nodes[0].name.replace(sha, collide(sha));
  }
  if (failure.startsWith('rest-')) {
    const jobs = JSON.parse(f.replies[2].stdout);
    if (failure === 'rest-missing') delete jobs.jobs[0].steps;
    else jobs.jobs[0].steps[0].name = steps.nodes[0].name.replace(retainedMerge, collide(retainedMerge));
    f.replies[2].stdout = JSON.stringify(jobs);
  }
  expect(f.snapshot().ci?.status).toBe('success');
  expect(f.f.ciSpy).toHaveBeenCalled();
});

it.each([false, true])('rechecks live base, retained ref, parents and exact jobs in two rounds (base run=%s)', onBase => {
  const f = prepareConcurrent(onBase);
  withGithubCommand(() => {
    expect(verifyDeliveryFreshness(f.settings(), 17, f.f.pull.head.sha)).toEqual({ base: f.f.pull.base.sha, merge: retainedMerge });
    expect(commandAccounting()).toMatchObject({ calls: 4, rest: 3, graphql: 1, writes: 0 });
  });
  expect(f.rounds()).toBe(2);
  expect(f.f.ciSpy).not.toHaveBeenCalled();
  const call = vi.mocked(child.execFileSync).mock.calls.find(call => call[1]?.[1] === 'graphql')!;
  const query = JSON.parse((call[2] as { input: string }).input).query;
  lintOwnedQuery(query);
  expect(graphqlBudget(query)).toEqual({ cost: 12, nodes: 2206 });
});

it.each(['base', 'ref', 'jobs', 'head', 'claim'])('keeps the exact existing refusal on %s change', field => {
  const f = prepareConcurrent();
  const head = f.f.pull.head.sha;
  if (field === 'base') f.data.repository.defaultBranchRef.target.oid = 'e'.repeat(40);
  if (field === 'ref') f.replies[0].stdout = '[]';
  if (field === 'jobs') f.replies[2].stdout = JSON.stringify({ total_count: 0, jobs: [] });
  if (field === 'claim') f.data.repository.pullRequest.mergeable = 'UNKNOWN';
  const requestedHead = field === 'head' ? 'f'.repeat(40) : head;
  f.f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), status: 'stale', tested_sha: null });
  expect(() => verifyDeliveryFreshness(f.settings(), 17, requestedHead)).toThrow(
    `Delivery blocked: merge-result CI required for head ${requestedHead} and current base ${f.data.repository.defaultBranchRef.target.oid}; retry guarded deliver for PR #17 to obtain current-base CI; retain task-impl, review and acceptance`);
  expect(f.f.ciSpy).toHaveBeenCalledWith(f.settings(), { sha: requestedHead, pr: '17', mode: 'merge-result' });
});

it('uses fresh successful fallback evidence without borrowing cached readiness CI', () => {
  const f = prepareConcurrent();
  f.replies[0].stdout = '[]';
  const evidence = { ...nativeCiEvidence(), tested_sha: retainedMerge, base_sha: f.f.pull.base.sha };
  f.f.ciSpy.mockReturnValue(evidence);
  expect(verifyDeliveryFreshness(f.settings(), 17, f.f.pull.head.sha)).toEqual({ base: f.f.pull.base.sha, merge: retainedMerge });
});

it.each([
  ['Verify and summarize check plan v1', 'success', true],
  ['Verify and summarize check plan v2', 'success', false],
  ['Verify and summarize check plan v1', 'skipped', false],
  ['Unrelated step', 'success', false],
  ['missing configuration', 'success', false],
  ['pending configuration', 'skipped', false],
  ['missing conclusion', null, false],
  ['pending summary', 'success', false],
  ['docs-only', 'skipped', true],
])('requires compatible plan verification at delivery (%s, %s)', (summary, conclusion, accepted) => {
  const fixture = prepareConcurrent();
  const jobs = JSON.parse(fixture.replies[2].stdout);
  jobs.jobs[0].steps.splice(1);
  jobs.jobs[0].steps.push({ name: 'Plan required checks', status: 'completed', conclusion: 'success' });
  const isNamedSummary = summary.startsWith('Verify and summarize') || summary === 'Unrelated step';
  jobs.jobs[0].steps.push({ name: isNamedSummary ? summary : 'Verify and summarize check plan v1',
    status: summary === 'pending summary' ? 'in_progress' : 'completed', conclusion: isNamedSummary ? conclusion : 'success' });
  if (summary !== 'missing configuration') jobs.jobs[0].steps.push({ name: 'Validate configuration',
    status: summary === 'pending configuration' ? 'in_progress' : 'completed', conclusion: isNamedSummary ? 'success' : conclusion });
  fixture.replies[2].stdout = JSON.stringify(jobs);
  fixture.snapshot();
  expect(fixture.f.ciSpy).toHaveBeenCalledTimes(accepted ? 0 : 1);
});

it.each(['success', 'skipped'])('requires conformance in legacy full merge verification (%s)', conclusion => {
  const fixture = prepareConcurrent();
  const jobs = JSON.parse(fixture.replies[2].stdout);
  jobs.jobs[0].steps.find((step: { name: string }) => step.name === 'Run conformance matrix').conclusion = conclusion;
  fixture.replies[2].stdout = JSON.stringify(jobs);
  fixture.snapshot();
  expect(fixture.f.ciSpy).toHaveBeenCalledTimes(conclusion === 'success' ? 0 : 1);
});

it.each([false, true])('refuses green jobs without plan evidence in the factory workflow (short title=%s)', short => {
  const fixture = prepareConcurrent(false, short);
  const jobs = JSON.parse(fixture.replies[2].stdout);
  if (short) jobs.jobs[0].steps.splice(1);
  else delete jobs.jobs[0].steps;
  fixture.replies[2].stdout = JSON.stringify(jobs);
  fixture.snapshot();
  expect(fixture.f.ciSpy).toHaveBeenCalled();
});
