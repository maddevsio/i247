import { z } from 'zod';
import { jobSchema, sha } from '../../src/ci/evidence.js';
import { verifyDeliveryFreshness } from '../../src/delivery/freshness.js';
import { withGithubCommand, commandAccounting } from '../../src/github/accounting.js';
import { lintOwnedQuery } from '../fixtures/graphql-query-policy.js';
import { graphqlBudget } from '../../src/github/query-budget.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as progress from '../../src/platform/command-progress.js';
import { githubProgressCounters } from '../../src/github/progress.js';
import { prepareConcurrent, retainedMerge } from '../fixtures/delivery-merge-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';

const objectSha = z.object({ sha });
const refsReply = z.array(z.object({ ref: z.string(), object: objectSha }));
const commitReply = objectSha.extend({ parents: z.array(objectSha) });
const jobsReply = z.object({ total_count: z.int(), jobs: z.array(jobSchema) });

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
it.each([false, true])('verifies the recorded lowercase event in four requests/two rounds (base run=%s)', onBase => {
  const fixture = prepareConcurrent(onBase);
  const suites = onBase ? fixture.data.repository.defaultBranchRef.target.checkSuites : fixture.data.repository.pullRequest.commits.nodes[0].commit.checkSuites;
  const steps = suites.nodes[0].checkRuns.nodes[0].steps!;
  steps.nodes.unshift(...['Set up job', 'Checkout', 'Fetch merge', 'Node', 'Set up Python', 'Restore cache'].map(name => ({ name })));
  steps.pageInfo.hasNextPage = true;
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
  const refs = refsReply.parse(JSON.parse(replies[0].stdout));
  const commit = commitReply.parse(JSON.parse(replies[1].stdout));
  const jobs = jobsReply.parse(JSON.parse(replies[2].stdout));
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

it.each(['closed', 'conflict', 'title', 'id', 'event', 'app', 'no-app', 'run', 'workflow', 'wrong-title', 'unconfigured', 'duplicate', 'pagination', 'schema', 'missing-merge'])('keeps %s snapshot uncertainty on the legacy path', failure => {
  const fixture = prepareConcurrent(), pull = fixture.data.repository.pullRequest;
  corruptClaim(fixture.data, failure);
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
  if (failure === 'truncated') {
    steps.pageInfo.hasNextPage = true;
    steps.nodes.splice(0);
  }
  if (failure === 'duplicate') steps.nodes.push(steps.nodes[0]);
  if (failure === 'malformed') steps.nodes[0].name = 'Verify candidate identity · invalid';
  if (failure === 'pr') steps.nodes[0].name = steps.nodes[0].name.replace('PR #17', 'PR #18');
  for (const [field, sha] of [['head', f.f.pull.head.sha], ['base', f.f.pull.base.sha], ['merge', retainedMerge]]) {
    if (failure === field) steps.nodes[0].name = steps.nodes[0].name.replace(sha, collide(sha));
  }
  if (failure.startsWith('rest-')) {
    const jobs = jobsReply.parse(JSON.parse(f.replies[2].stdout));
    if (failure === 'rest-missing') delete jobs.jobs[0].steps;
    else jobs.jobs[0].steps![0].name = steps.nodes[0].name.replace(retainedMerge, collide(retainedMerge));
    f.replies[2].stdout = JSON.stringify(jobs);
  }
  expect(f.snapshot().ci?.status).toBe('success');
  expect(f.f.ciSpy).toHaveBeenCalled();
});

it.each([false, true])('rechecks live base, retained ref, parents and exact jobs in two rounds (base run=%s)', async onBase => {
  const f = prepareConcurrent(onBase);
  await withGithubCommand(() => {
    expect(verifyDeliveryFreshness(f.settings(), 17, f.f.pull.head.sha)).toMatchObject({ base: f.f.pull.base.sha, merge: retainedMerge, ci: { status: 'success' } });
    expect(commandAccounting()).toMatchObject({ calls: 4, rest: 3, graphql: 1, writes: 0 });
  });
  expect(f.rounds()).toBe(2);
  expect(f.f.ciSpy).not.toHaveBeenCalled();
  const call = vi.mocked(child.execFileSync).mock.calls.find(call => call[1]?.[1] === 'graphql')!;
  const query = readGithubInput(call[2], githubGraphqlInputSchema).query;
  lintOwnedQuery(query);
  expect(graphqlBudget(query)).toEqual({ cost: 12, nodes: 11656 });
  expect(query).toContain('steps(first:10)');
  expect(query).not.toContain('number:5');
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
  const evidence = { ...nativeCiEvidence(), tested_sha: retainedMerge, base_sha: f.f.pull.base.sha, base_ref: 'main' };
  f.f.ciSpy.mockReturnValue(evidence);
  expect(verifyDeliveryFreshness(f.settings(), 17, f.f.pull.head.sha)).toEqual({ base: f.f.pull.base.sha, merge: retainedMerge, ci: evidence });
});

it.each(['missing', 'skipped', 'pending', 'duplicate'])('rejects a green job with %s check summary evidence', failure => {
  const fixture = prepareConcurrent();
  const jobs = jobsReply.parse(JSON.parse(fixture.replies[2].stdout));
  const steps = jobs.jobs[0].steps!;
  const index = steps.findIndex(step => step.name === 'Generated check summary');
  const summary = steps[index];
  if (failure === 'missing') steps.splice(index, 1);
  if (failure === 'skipped') summary.conclusion = 'skipped';
  if (failure === 'pending') summary.status = 'in_progress';
  if (failure === 'duplicate') steps.push(summary);
  fixture.replies[2].stdout = JSON.stringify(jobs);
  fixture.snapshot();
  expect(fixture.f.ciSpy).toHaveBeenCalled();
});

it.each([false, true])('refuses green jobs without plan evidence in the factory workflow (short title=%s)', short => {
  const fixture = prepareConcurrent(false, short);
  const jobs = jobsReply.parse(JSON.parse(fixture.replies[2].stdout));
  if (short) jobs.jobs[0].steps!.splice(1);
  else delete jobs.jobs[0].steps;
  fixture.replies[2].stdout = JSON.stringify(jobs);
  fixture.snapshot();
  expect(fixture.f.ciSpy).toHaveBeenCalled();
});

it('refuses the wrong base before consuming CI evidence', () => {
  const fixture = prepareConcurrent();
  fixture.data.repository.pullRequest.baseRefName = 'other';
  expect(fixture.snapshot).toThrow('expected main, actual other');
  expect(fixture.f.ciSpy).not.toHaveBeenCalled();
});

it('reads and validates merge CI against the named GraphQL target', () => {
  const f = prepareConcurrent();
  const settings = f.settings();
  settings.delivery.targetBranch = 'dev';
  f.data.repository.defaultBranchRef.name = 'dev';
  f.data.repository.pullRequest.baseRefName = 'dev';
  const head = f.f.pull.head.sha;
  const evidence = { ...nativeCiEvidence(), tested_sha: retainedMerge, base_sha: f.f.pull.base.sha, base_ref: 'main' };
  f.f.ciSpy.mockReturnValue(evidence);
  expect(() => verifyDeliveryFreshness(settings, 17, head)).toThrow('expected dev, actual main');
  evidence.base_ref = 'dev';
  expect(verifyDeliveryFreshness(settings, 17, head).merge).toBe(retainedMerge);
  const call = vi.mocked(child.execFileSync).mock.calls.find(([, args]) => args?.includes('graphql'));
  expect(readGithubInput(call?.[2], githubGraphqlInputSchema).query).toContain('defaultBranchRef:ref(qualifiedName:"refs/heads/dev")');
});

it.each([undefined, 'dev'])('refuses a missing GraphQL target with config value %s', target => {
  const f = prepareConcurrent();
  f.f.config.githubReadiness!.delivery.targetBranch = target;
  vi.mocked(child.execFileSync).mockImplementationOnce(() => JSON.stringify({ data: { ...f.data, repository: { ...f.data.repository, defaultBranchRef: null } } }));
  const expected = target ? 'Delivery target branch dev is missing' : 'GitHub default branch unavailable';
  expect(f.snapshot).toThrow(expected);
});
