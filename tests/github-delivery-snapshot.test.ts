import { assertBudget } from './github-budget.js';
import * as child from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { githubFixture } from './github-fixture.js';
import { snapshotFixture } from './delivery-snapshot-fixture.js';
import { nativeCiEvidence, previousSha } from './fixture.js';
import { githubDelivery } from '../src/github-delivery.js';
import * as bulkCi from '../src/board-ci.js';
import { VerbRefusal } from '../src/verb-refusal.js';
import { deliverySnapshotQuery, githubDeliverySnapshot } from '../src/github-delivery-snapshot.js';
import { observePr, readinessForIssue } from '../src/pr-observation.js';
import { prStatus } from '../src/pr-readiness.js';
import { graphqlBudget } from '../src/github-query-budget.js';
import { commandAccounting, withGithubCommand } from '../src/github-accounting.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => { f = githubFixture(); });
const settings = () => readinessForIssue(f.config.projects.example.githubReadiness!, 8);

it.each([true, false, null])('keeps readiness identical for mergeability %s in one query', mergeable => {
  f.pull.mergeable = mergeable;
  const original = observePr(settings(), 17);
  withGithubCommand(() => {
    const snapshot = githubDeliverySnapshot(settings(), 17);
    expect(prStatus(settings(), snapshot.facts)).toEqual(prStatus(settings(), original));
    expect(commandAccounting()).toMatchObject({ rest: 0, graphql: 1, writes: 0, points: 1 });
  });
  expect(graphqlBudget(deliverySnapshotQuery(17, 8))).toEqual({ cost: 1, nodes: 176 });
});

it('retains workflow identity and verifies exact attempt jobs independently', () => {
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
  f.boardCiSpy.mockRestore();
  const evidence = nativeCiEvidence();
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ total_count: 1, jobs: evidence.jobs }) } as ReturnType<typeof child.spawnSync>);
  const snapshot = assertBudget('delivery readiness snapshot with native CI', () => githubDeliverySnapshot(settings(), 17));
  expect(snapshot.ci).toMatchObject({ status: 'success', tested_sha: f.pull.head.sha, run: { run_attempt: 1 } });
});

it.each(['writer', 'pr', 'issue', 'commit', 'comparison', 'identity', 'zero', 'schema'])('refuses %s snapshot before effects', failure => {
  const data = snapshotFixture(f);
  if (failure === 'schema') data.repository.issue.body = null as unknown as string;
  if (failure === 'writer') data.viewer.login = 'other';
  if (failure === 'pr') data.repository.pullRequest.number++;
  if (failure === 'issue') data.repository.issue.number++;
  if (failure === 'commit') data.repository.pullRequest.commits.nodes[0].commit.oid = 'b'.repeat(40);
  if (failure === 'comparison') data.repository.defaultBranchRef.compare.headTarget.oid = 'b'.repeat(40);
  if (failure === 'identity') data.repository.pullRequest.commits.nodes[0].commit.checkSuites.nodes[0].checkRuns.nodes[0].url = 'https://github.com/unknown';
  if (failure === 'zero') data.repository.pullRequest.commits.nodes[0].commit.checkSuites.nodes[0].checkRuns.nodes[0].url = 'https://github.com/runs/0';
  vi.mocked(child.execFileSync).mockReturnValue(JSON.stringify({ data }));
  expect(() => githubDeliverySnapshot(settings(), 17)).toThrow();
});

it('retains absent or stale requirements as unknown metadata', () => {
  f.issues.get(8)!.body += '\nChanged requirements';
  expect(githubDeliverySnapshot(settings(), 17).facts.metadata).toBeNull();
  f.issues.get(8)!.body = 'No managed state';
  expect(githubDeliverySnapshot(settings(), 17).facts.metadata).toBeNull();
});

it('keeps ordered native reviews and checks, including a pending check conclusion', () => {
  const sha = f.pull.head.sha;
  f.checks.push({ ...f.checks[0], id: 2, html_url: 'https://github.com/maddevsio/i247/actions/runs/2' });
  f.reviews.push(...[2, 1].map(id => ({ id, commit_id: sha, state: 'CHANGES_REQUESTED', user: { login: 'reviewer' }, html_url: `https://github.com/maddevsio/i247/pull/17#pullrequestreview-${id}` })));
  const original = observePr(settings(), 17);
  expect(prStatus(settings(), githubDeliverySnapshot(settings(), 17).facts)).toEqual(prStatus(settings(), original));
  const data = snapshotFixture(f);
  data.repository.pullRequest.commits.nodes[0].commit.checkSuites.nodes[0].checkRuns.nodes[0].conclusion = null as unknown as string;
  data.repository.pullRequest.state = 'MERGED';
  data.repository.pullRequest.mergeStateStatus = 'FUTURE';
  vi.mocked(child.execFileSync).mockReturnValue(JSON.stringify({ data }));
  const snapshot = githubDeliverySnapshot(settings(), 17);
  expect(snapshot.facts.checks[0].conclusion).toBeNull();
  expect(snapshot.facts.pull).toMatchObject({ state: 'closed', mergeable_state: 'unknown' });
});

it('reobserves after durable retirement and refuses a draft before retiring receipts', () => {
  const state = f.state();
  state.requests.push({ id: 'stale', digest: 'a'.repeat(64), publication: { pr: 17, sha: previousSha, workCycle: 1, status: 'pending', error: null } });
  f.setState(state);
  expect(() => githubDelivery(settings(), 17).readiness()).toThrow('open, ready');
  expect(f.state().requests[0].publication!.status).toBe('pending');
  f.pull.draft = false;
  expect(() => githubDelivery(settings(), 17).readiness()).toThrow('Delivery blocked');
  expect(f.state().requests[0].publication!.status).toBe('superseded');
  const observations = { ci: new Map(), briefs: new Map(), candidate: observePr(settings(), 17) };
  expect(() => githubDelivery(settings(), 17, observations).readiness()).toThrow('Delivery blocked');
});

it.each(['reviews', 'labels', 'suites', 'checks'])('retains existing paginated readers for large %s connections', field => {
  const data = snapshotFixture(f);
  const pull = data.repository.pullRequest;
  const suites = pull.commits.nodes[0].commit.checkSuites;
  if (field === 'reviews') pull.reviews.pageInfo.hasNextPage = true;
  if (field === 'labels') pull.labels.pageInfo.hasNextPage = true;
  if (field === 'suites') suites.pageInfo.hasNextPage = true;
  if (field === 'checks') suites.nodes[0].checkRuns.pageInfo.hasNextPage = true;
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => args?.[1] === 'graphql' ? JSON.stringify({ data }) : transport(command, args, options));
  expect(githubDeliverySnapshot(settings(), 17).ci?.status).toBe('success');
  const cache = new Map([[f.pull.head.sha, nativeCiEvidence()]]);
  expect(githubDeliverySnapshot(settings(), 17, cache).ci).toBe(cache.get(f.pull.head.sha));
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.pop();
  expect(githubDeliverySnapshot(settings(), 17).ci).toBeNull();
});

it('retains the existing stale-CI refusal when attempt identity cannot be proven in bulk', () => {
  f.boardCiSpy.mockRestore();
  f.ciSpy.mockRestore();
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
  const evidence = nativeCiEvidence();
  vi.mocked(child.spawnSync).mockImplementation((_cmd, args) => {
    const endpoint = String(args!.at(-1));
    const data = endpoint.includes('/workflows/') ? { total_count: 1, workflow_runs: [evidence.run] }
      : endpoint.includes('/jobs?') ? { total_count: 1, jobs: [{ ...evidence.jobs[0], run_attempt: 2 }] } : evidence.run;
    return { status: 0, stdout: JSON.stringify(data) } as ReturnType<typeof child.spawnSync>;
  });
  expect(githubDeliverySnapshot(settings(), 17).ci).toMatchObject({ status: 'stale', reason: 'job_identity_mismatch' });
});

it('propagates rate-limit refusals without trying another CI reader', () => {
  vi.mocked(bulkCi.boardCi).mockImplementation(() => { throw new VerbRefusal('rate limited'); });
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
  expect(() => githubDeliverySnapshot(settings(), 17)).toThrow('rate limited');
  expect(f.ciSpy).not.toHaveBeenCalled();
});

it('rethrows unexpected bulk CI errors without invoking the fallback', () => {
  const error = new TypeError('unexpected programming error');
  vi.mocked(bulkCi.boardCi).mockImplementation(() => { throw error; });
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
  expect(() => githubDeliverySnapshot(settings(), 17)).toThrow(error);
  expect(f.ciSpy).not.toHaveBeenCalled();
});

it.each(['validation', 'transport', 'json'])('falls back for expected %s observation errors', async kind => {
  const { z } = await import('zod');
  const { CiApiError } = await import('../src/ci-api.js');
  const errors = { validation: new z.ZodError([]), transport: new CiApiError('github_unavailable'), json: new SyntaxError('Invalid JSON') };
  vi.mocked(bulkCi.boardCi).mockImplementation(() => { throw errors[kind as keyof typeof errors]; });
  f.config.projects.example.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
  expect(githubDeliverySnapshot(settings(), 17).ci?.status).toBe('success');
  expect(f.ciSpy).toHaveBeenCalledOnce();
});
