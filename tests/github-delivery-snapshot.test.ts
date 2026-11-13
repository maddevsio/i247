import { assertBudget } from './github-budget.js';
import * as child from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { githubFixture } from './github-fixture.js';
import { snapshotFixture } from './delivery-snapshot-fixture.js';
import { nativeCiEvidence } from './fixture.js';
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

it.each(['writer', 'pr', 'issue', 'commit', 'comparison', 'incomplete', 'identity', 'zero'])('refuses %s snapshot before effects', failure => {
  const data = snapshotFixture(f);
  if (failure === 'writer') data.viewer.login = 'other';
  if (failure === 'pr') data.repository.pullRequest.number++;
  if (failure === 'issue') data.repository.issue.number++;
  if (failure === 'commit') data.repository.pullRequest.commits.nodes[0].commit.oid = 'b'.repeat(40);
  if (failure === 'comparison') data.repository.defaultBranchRef.compare.headTarget.oid = 'b'.repeat(40);
  if (failure === 'incomplete') data.repository.pullRequest.reviews.pageInfo.hasNextPage = true;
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

it('reobserves after durable retirement and refuses a draft before retiring receipts', async () => {
  const { githubDelivery } = await import('../src/github-delivery.js');
  const { previousSha } = await import('./fixture.js');
  const state = f.state();
  state.requests.push({ id: 'stale', digest: 'a'.repeat(64), publication: { pr: 17, sha: previousSha, workCycle: 1, status: 'pending', error: null } });
  f.setState(state);
  expect(() => githubDelivery(settings(), 17).readiness()).toThrow('open, ready');
  expect(f.state().requests[0].publication!.status).toBe('pending');
  f.pull.draft = false;
  expect(() => githubDelivery(settings(), 17).readiness()).toThrow('Delivery blocked');
  expect(f.state().requests[0].publication!.status).toBe('superseded');
});
