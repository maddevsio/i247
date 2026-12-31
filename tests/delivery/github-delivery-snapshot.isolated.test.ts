import { lintOwnedQuery } from '../fixtures/graphql-query-policy.js';
import * as nativeCi from '../../src/ci/ci.js';
import { assertBudget } from '../fixtures/github-budget.js';
import * as child from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { githubFixture, newFixtureBot } from '../fixtures/github-fixture.js';
import { snapshotFixture } from '../fixtures/delivery-snapshot-fixture.js';
import { nativeCiEvidence, previousSha } from '../fixtures/fixture.js';
import { githubDelivery } from '../../src/delivery/github-delivery.js';
import * as bulkCi from '../../src/board/ci.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { deliverySnapshotQuery, githubDeliverySnapshot } from '../../src/delivery/github-delivery-snapshot.js';
import { observePr, readinessForIssue } from '../../src/pr/observation.js';
import { prStatus } from '../../src/pr/readiness.js';
import { graphqlBudget } from '../../src/github/query-budget.js';
import { commandAccounting, withGithubApp, withGithubCommand } from '../../src/github/accounting.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
let f: ReturnType<typeof githubFixture>;
beforeEach(() => { f = githubFixture(); });
const settings = () => readinessForIssue(f.config.githubReadiness!, 8);

it.each([true, false, null])('keeps readiness identical for mergeability %s in one query', async mergeable => {
  f.pull.mergeable = mergeable;
  const original = observePr(settings(), 17);
  await withGithubCommand(() => {
    const snapshot = githubDeliverySnapshot(settings(), 17);
    expect(prStatus(settings(), snapshot.facts)).toEqual(prStatus(settings(), original));
    expect(commandAccounting()).toMatchObject({ rest: 0, graphql: 1, writes: 0, points: 1 });
  });
  lintOwnedQuery(deliverySnapshotQuery(17, 8));
  lintOwnedQuery(deliverySnapshotQuery(17, 8, true));
  expect(graphqlBudget(deliverySnapshotQuery(17, 8))).toEqual({ cost: 1, nodes: 1376 });
  expect(graphqlBudget(deliverySnapshotQuery(17, 8, true))).toEqual({ cost: 12, nodes: 11876 });
});

it('retains workflow identity and verifies exact attempt jobs independently', () => {
  f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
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

it.each(['reviews', 'labels', 'suites', 'checks'].flatMap(field => ['success', 'failure', 'pending'].map(status => ({ field, status }))))('preserves $status readiness for large $field connections', ({ field, status }) => {
  f.checks[0].status = status === 'pending' ? 'in_progress' : 'completed';
  f.checks[0].conclusion = status === 'failure' ? 'failure' : 'success';
  const data = snapshotFixture(f);
  const pull = data.repository.pullRequest;
  const suites = pull.commits.nodes[0].commit.checkSuites;
  if (field === 'reviews') pull.reviews.pageInfo.hasNextPage = true;
  if (field === 'labels') pull.labels.pageInfo.hasNextPage = true;
  if (field === 'suites') suites.pageInfo.hasNextPage = true;
  if (field === 'checks') suites.nodes[0].checkRuns.pageInfo.hasNextPage = true;
  requireCiOutcome();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => args?.[1] === 'graphql' ? JSON.stringify({ data }) : transport(command, args, options));
  const expected = prStatus(settings(), observePr(settings(), 17), nativeCi.ciSnapshot(settings(), { sha: f.pull.head.sha }));
  const snapshot = githubDeliverySnapshot(settings(), 17);
  expect(snapshot.ci?.status).toBe(status);
  expect(prStatus(settings(), snapshot.facts, snapshot.ci)).toEqual(expected);
  const cache = new Map([[f.pull.head.sha, nativeCiEvidence()]]);
  expect(githubDeliverySnapshot(settings(), 17, cache).ci).toBe(cache.get(f.pull.head.sha));
  f.config.githubReadiness!.taskDefaults!.outcomes.pop();
  expect(githubDeliverySnapshot(settings(), 17).ci).toBeNull();
});

function requireCiOutcome() {
  f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'CI', requiredForDelivery: true });
}

function observeActualCi() {
  f.boardCiSpy.mockRestore();
  f.ciSpy.mockRestore();
  requireCiOutcome();
  return nativeCiEvidence();
}

it('retains the existing stale-CI refusal when attempt identity cannot be proven in bulk', () => {
  const evidence = observeActualCi();
  vi.mocked(child.spawnSync).mockImplementation((_cmd, args) => {
    const endpoint = String(args!.filter(value => value !== '--include').at(-1));
    let data;
    if (endpoint.includes('/workflows/')) data = { total_count: 1, workflow_runs: [evidence.run] };
    else if (endpoint.includes('/jobs?')) data = { total_count: 1, jobs: [{ ...evidence.jobs[0], run_attempt: 2 }] };
    else data = evidence.run;
    return { status: 0, stdout: JSON.stringify(data) } as ReturnType<typeof child.spawnSync>;
  });
  expect(githubDeliverySnapshot(settings(), 17).ci).toMatchObject({ status: 'stale', reason: 'job_identity_mismatch' });
});

it('propagates rate-limit refusals without trying another CI reader', () => {
  vi.mocked(bulkCi.boardCi).mockImplementation(() => { throw new VerbRefusal('rate limited'); });
  requireCiOutcome();
  expect(() => githubDeliverySnapshot(settings(), 17)).toThrow('rate limited');
  expect(f.ciSpy).not.toHaveBeenCalled();
});

it('rethrows unexpected bulk CI errors without invoking the fallback', () => {
  const error = new TypeError('unexpected programming error');
  vi.mocked(bulkCi.boardCi).mockImplementation(() => { throw error; });
  requireCiOutcome();
  expect(() => githubDeliverySnapshot(settings(), 17)).toThrow(error);
  expect(f.ciSpy).not.toHaveBeenCalled();
});

it.each(['validation', 'transport', 'json'])('falls back for expected %s observation errors', async kind => {
  const { z } = await import('zod');
  const { CiApiError } = await import('../../src/ci/api.js');
  const errors = { validation: new z.ZodError([]), transport: new CiApiError('github_unavailable'), json: new SyntaxError('Invalid JSON') };
  vi.spyOn(bulkCi, 'boardCi').mockImplementation(() => { throw errors[kind as keyof typeof errors]; });
  requireCiOutcome();
  expect(githubDeliverySnapshot(settings(), 17).ci?.status).toBe('success');
  expect(f.ciSpy).toHaveBeenCalledOnce();
});

it.each(['success', 'pending', 'failure'])('matches legacy %s readiness when extra workflow runs require more reads', async status => {
  const evidence = observeActualCi();
  evidence.run.status = status === 'pending' ? 'in_progress' : 'completed';
  evidence.run.conclusion = status === 'success' ? 'success' : 'failure';
  evidence.jobs[0].status = evidence.run.status; evidence.jobs[0].conclusion = evidence.run.conclusion;
  const newerRun = { ...evidence.run, id: 99, status: 'completed', conclusion: 'failure', html_url: 'https://github.com/run/99' };
  const newerJob = { ...evidence.jobs[0], id: 199, run_id: 99, status: 'completed', conclusion: 'failure', html_url: 'https://github.com/job/199' };
  const data = snapshotFixture(f);
  const suites = data.repository.pullRequest.commits.nodes[0].commit.checkSuites.nodes;
  suites[0].status = evidence.run.status.toUpperCase(); suites[0].conclusion = evidence.run.conclusion.toUpperCase();
  suites[0].checkRuns.nodes[0].status = evidence.jobs[0].status.toUpperCase();
  suites[0].checkRuns.nodes[0].conclusion = evidence.jobs[0].conclusion.toUpperCase();
  const newerSuite = structuredClone(suites[0]);
  newerSuite.workflowRun.url = newerRun.html_url; newerSuite.status = 'COMPLETED'; newerSuite.conclusion = 'FAILURE';
  Object.assign(newerSuite.checkRuns.nodes[0], { status: 'COMPLETED', conclusion: 'FAILURE', url: newerJob.html_url, detailsUrl: newerJob.html_url });
  suites.push(newerSuite);
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => args?.[1] === 'graphql' ? JSON.stringify({ data }) : transport(command, args, options));
  vi.mocked(child.spawnSync).mockImplementation((_cmd, args) => {
    const endpoint = String(args!.filter(value => value !== '--include').at(-1));
    const job = endpoint.includes('/99/') ? newerJob : evidence.jobs[0];
    let value;
    if (endpoint.includes('/workflows/')) value = { total_count: 2, workflow_runs: [newerRun, evidence.run] };
    else if (endpoint.includes('/jobs?')) value = { total_count: 1, jobs: [job] };
    else if (endpoint.endsWith('/99')) value = newerRun;
    else value = evidence.run;
    return { status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof child.spawnSync>;
  });
  const legacy = prStatus(settings(), observePr(settings(), 17), nativeCi.ciSnapshot(settings(), { sha: f.pull.head.sha }));
  await withGithubCommand(() => {
    const snapshot = githubDeliverySnapshot(settings(), 17);
    expect(snapshot.ci?.status).toBe(status);
    expect(prStatus(settings(), snapshot.facts, snapshot.ci)).toEqual(legacy);
    expect(commandAccounting()).toMatchObject({ graphql: 1, rest: status === 'success' ? 1 : 2 });
  });
});

function incompleteReviewSnapshot(strategy: 'head-contains-base' | 'merge-result') {
  f.config.githubReadiness!.delivery = { freshness: strategy };
  requireCiOutcome();
  const data = snapshotFixture(f);
  data.repository.pullRequest.reviews.pageInfo.hasNextPage = true;
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => args?.[1] === 'graphql' ? JSON.stringify({ data }) : transport(command, args, options));
}

it('retains merge-result PR identity when a large connection requires legacy transport', () => {
  incompleteReviewSnapshot('merge-result');
  const ci = { ...nativeCiEvidence(), identity: 'merge-result' as const, pr: '17', base_sha: f.pull.base.sha };
  f.ciSpy.mockReturnValue(ci);
  expect(githubDeliverySnapshot(settings(), 17).ci).toBe(ci);
  expect(f.ciSpy).toHaveBeenCalledWith(settings(), { sha: f.pull.head.sha, pr: '17' });
});

it.each(['head-contains-base', 'merge-result'] as const)('uses %s recovery policy after an incomplete merged snapshot', strategy => {
  Object.assign(f.pull, { merged: true, state: 'closed' });
  incompleteReviewSnapshot(strategy);
  const snapshot = githubDeliverySnapshot(settings(), 17);
  if (strategy === 'merge-result') { expect(snapshot.ci).toBeNull(); expect(f.ciSpy).not.toHaveBeenCalled(); }
  else { expect(snapshot.ci?.status).toBe('success'); expect(f.ciSpy).toHaveBeenCalledOnce(); }
});

it('observes exact delivery facts without a human viewer lookup for a verified App', () => {
  const app = newFixtureBot();
  const transport = vi.mocked(child.execFileSync);
  const callStart = transport.mock.calls.length;
  const snapshot = withGithubApp(app, () => githubDeliverySnapshot(settings(), 17));
  const githubCalls = transport.mock.calls.slice(callStart).filter(([command]) => command === 'gh');
  expect(githubCalls.some(([, args]) => args?.[1]?.endsWith('/pulls/17'))).toBe(true);
  for (const [, , options] of githubCalls) expect(options?.env?.GH_TOKEN).toBe(app.token);
  expect(snapshot.head.sha).toBe(f.pull.head.sha);
  expect(snapshot.facts.metadata?.assignment?.active).toBe(true);
  expect(f.calls.some(call => call.endpoint === 'graphql' || call.endpoint === 'user')).toBe(false);
});

it('preserves direct legacy merge and close command bindings', () => {
  const contract = { ...settings(), installation: undefined };
  const transport = vi.mocked(child.execFileSync).mockReset().mockReturnValue('');
  const delivery = githubDelivery(contract, 17);
  delivery.merge(f.pull.head.sha, f.pull.base.ref);
  delivery.close();
  expect(transport.mock.calls.map(([, args]) => args)).toEqual([
    ['pr', 'merge', '17', '--repo', contract.repository, '--squash', '--match-head-commit', f.pull.head.sha],
    ['issue', 'close', '8', '--repo', contract.repository],
  ]);
});
