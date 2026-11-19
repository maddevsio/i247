import { taskCandidate, taskSummary } from '../../src/task/task-candidate.js';
import * as inventory from '../../src/bootstrap/handover.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { execFileSync } from 'node:child_process';
import { runCli } from '../../src/cli/cli.js';
import { renderTask } from '../../src/task/render-task-status.js';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import * as githubFixtures from '../fixtures/github-fixture.js';
import { actors, candidateSha, previousSha, nativeCiEvidence, fixtureConfigFile } from '../fixtures/fixture.js';
import * as ci from '../../src/ci/ci.js';
import { boardMergeObservations } from '../../src/board/board-merge-observation.js';
import { rowAction } from '../../src/board/board-action.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { readWorkflow } from '../../src/config/workflow.js';
import * as ciApi from '../../src/ci/ci-api.js';
import { mergeResultTitle } from '../../src/ci/ci-merge-result.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let f: ReturnType<typeof githubFixtures.githubFixture>;
const fixtureFile = fixtureConfigFile();
afterAll(fixtureFile.remove);
const context = { project: 'example', config: fixtureFile.path };
const verb = (command: string, fields = {}, actor = actors.implementer) => runTaskVerb(f.config, actor, { command, projectId: 'example', issue: 8, ...fields });
beforeEach(() => { vi.mocked(execFileSync).mockReset(); f = githubFixtures.githubFixture(); f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'REVIEW', meaning: 'Review', source: 'review', next: 'Review', requiredForDelivery: true }); });
it('renders the current-cycle start receipt while keeping JSON facts unchanged and respecting stronger phases', () => {
  verb('task-start');
  const status = projectTaskStatus(f.config.githubReadiness!, 8);
  const original = structuredClone(status);
  expect(renderTask(status, context)).toContain(`phase: ⏳ in progress — started ${status.execution!.startedAt}`);
  expect(renderTask(status, context)).not.toContain('execution unverified');
  expect(status).toEqual(original);
  status.execution!.next = null;
  expect(renderTask(status, context)).toContain('in progress');
  status.phase = 'Closed — native GitHub issue';
  expect(renderTask(status, context)).not.toContain('in progress');
});
it('observes the live candidate for JSON and text and renders all CI outcomes without claiming missing observations green', () => {
  verb('task-impl', { pr: 17, summary: 'Done' });
  const status = projectTaskStatus(f.config.githubReadiness!, 8);
  for (const [state, icon] of [['success', '✅'], ['failure', '❌'], ['pending', '⏳'], ['cancelled', '❌ cancelled'], ['no-run', '❔ no run'], ['stale', '❔ stale'], ['unavailable', '❔ unavailable']] as const) {
    expect(renderTask(status, context, { ...nativeCiEvidence(), status: state })).toContain(`CI ${icon}`);
  }
  const output: string[] = [];
  f.ciSpy.mockClear();
  const args = ['task-status', '--config', context.config, '--project', 'example', '--issue', '8'];
  runCli([...args, '--format', 'json'], value => output.push(value));
  expect(f.ciSpy).toHaveBeenCalledTimes(1);
  runCli(args, value => output.push(value));
  expect(f.ciSpy).toHaveBeenCalledWith(expect.anything(), { sha: candidateSha, pr: '17' });
  expect(output[1]).toContain('CI ✅');
  expect(JSON.parse(output[0]).ci.status).toBe('success');
});
it.each(['review', 'decide'])('refuses %s before a result or for a stale result without recording a decision or publishing', command => {
  verb('task-assign', { targetRole: 'reviewer', targetSession: actors.reviewer.sessionId }, actors.coordinator);
  const review = () => verb(command, { pr: 17, verdict: 'approve', notes: 'Checked' }, actors.reviewer);
  for (const stale of ['missing', 'sha', 'requirements']) {
    if (stale !== 'missing') {
      const state = f.state();
      state.progress = { sha: stale === 'sha' ? previousSha : candidateSha, requirementsHash: 'b'.repeat(64), at: state.updatedAt, reason: 'Done', next: 'Review', trigger: 'Reply', evidence: [], slices: [] };
      f.setState(state);
    }
    const before = f.state();
    expect(review).toThrow(`no task-impl for ${candidateSha}; wait for the implementer`);
    expect(f.state()).toEqual(before);
  }
});
function candidate() {
  const state = f.state();
  state.progress = { sha: candidateSha, requirementsHash: state.requirements.hash, at: githubFixtures.bodyTime, reason: 'Reported work', next: 'Independent review and acceptance', trigger: 'Decision', evidence: [f.pull.html_url], slices: [] };
  f.setState(state);
  const config = readinessForIssue(f.config.githubReadiness!, 8);
  const status = projectTaskStatus(config, 8);
  const decision = { id: 'decision', pr: 17, assignmentId: 'reviewer', purpose: 'review', sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['review'], at: githubFixtures.bodyTime, revokedAt: null, verdict: 'passed' as const, role: 'reviewer', sessionId: 'reviewer', reason: 'Checked', evidence: [] };
  status.decisions = ['review', 'acceptance'].map(purpose => ({ purpose, scope: purpose, decision, carriedFrom: null, recheck: null }));
  config.outcomes.push(...status.decisions.map(d => ({ id: d.scope, meaning: d.purpose, source: 'decision' as const, next: 'Decide', requiredForDelivery: true })));
  return { config, status, project: () => taskCandidate(config, status, f.config) };
}
function deliveryRoute(c: ReturnType<typeof candidate>, roles = ['shipper']) {
  f.config.roles.shipper = { ...f.config.roles.coordinator, permissions: ['github.update', 'delivery.execute'] };
  c.config.workflow = { initial: 'ship', stages: {
    ship: { owner: { roles }, roles, entry: ['Approved candidate'], output: 'Verified delivery', criteria: [], terminal: false, transitions: [{ to: 'done', when: 'Delivered' }] },
    done: { owner: { roles }, roles, entry: ['Delivered'], output: 'Delivery recorded', criteria: [], terminal: true, transitions: [] },
  } };
}
it('routes closed merged candidate reporting and exact-head record retry to the explicit delivery role', () => {
  const c = candidate();
  deliveryRoute(c);
  c.status.nativeState = 'closed'; f.pull.merged = true;
  const original = structuredClone(c.status);
  expect(c.project()).toMatchObject({ phase: 'Delivered (record pending)', next: 'Retry: i247 deliver --project <project> --role shipper --session <actual-delivery-session> --issue 8 --pr 17' });
  expect(c.status).toEqual(original);
  c.status.delivery = { pr: 17, sha: candidateSha, at: githubFixtures.bodyTime };
  expect(c.project()).toMatchObject({ phase: 'Delivered — merge and closure recorded', next: 'Report verified delivery to the shipper' });
  f.pull.head.sha = previousSha;
  expect(c.project().phase).toBe('Delivered (record pending)');
});
it('keeps observed delivery facts while diagnosing missing, ambiguous and unauthorized configured routes', () => {
  const c = candidate();
  c.status.nativeState = 'closed'; f.pull.merged = true;
  expect(c.project()).toMatchObject({ phase: 'Delivered (record pending)', next: expect.stringContaining('Missing workflow delivery route') });
  deliveryRoute(c, ['shipper', 'coordinator']);
  expect(c.project().next).toContain('Ambiguous workflow delivery route: shipper, coordinator');
  deliveryRoute(c);
  f.config.roles.shipper.permissions = ['github.update'];
  expect(c.project().next).toContain('Invalid workflow delivery role shipper');
  f.config.roles.shipper.permissions = ['delivery.execute'];
  expect(c.project().next).toContain('configure github.update and delivery.execute');
  delete f.config.roles.shipper;
  expect(c.project().next).toContain('Invalid workflow delivery role shipper');
});
it('shows ready and deliver only with current result, CI and all required decisions', () => {
  const c = candidate();
  expect(c.project()).toMatchObject({ phase: expect.stringContaining('ready'), next: expect.stringContaining('deliver') });
  const result = c.project();
  expect(result.summary).toBe('result ✅ verified aaaaaaa · CI ✅ · review ✅ · acceptance ✅');
  const taskText = renderTask(result, { project: 'example', config: 'i247.yaml' }, result.ci);
  const handoverText = inventory.renderHandover({ kind: 'handover', project: 'example', installationState: { status: 'unknown', next: 'state status' }, tasks: [{ ...result, candidate: result.pull, pendingPublications: [] }], operatingRules: [], next: 'Use recorded actions' });
  expect(handoverText).toContain(taskText.split('\n').find(line => line.startsWith('summary:'))!);
  for (const purpose of ['review', 'acceptance']) {
    const saved = c.status.decisions.find(d => d.purpose === purpose)!;
    const receipt = saved.decision;
    saved.decision = null;
    const result = c.project();
    expect(result.next).toBe(`Assign/record ${purpose} (${purpose === 'review' ? 'reviewer' : 'acceptor'}) for this head`);
    expect(result.phase).toContain('independent decisions required');
    saved.decision = receipt;
  }
  c.status.decisions[0].decision!.verdict = 'failed';
  expect(c.project().next).toContain('review');
});
it('keeps missing and unsuccessful CI explicit and preserves publication and closed-issue precedence', () => {
  const c = candidate();
  f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), status: 'pending' });
  expect(c.project().next).toContain('Obtain green CI');
  expect(c.project().summary).toContain('(exact-head CI required)');
  deliveryRoute(c);
  c.status.decisions = [];
  expect(c.project().next).toContain('Obtain green CI');
  c.status.nativeState = 'closed';
  expect(c.project().phase).toBe(c.status.phase);
  c.status.nativeState = 'open';
  c.status.publication = [{ status: 'pending' }] as typeof c.status.publication;
  expect(c.project().next).toBe(c.status.next);
  c.status.progress = null;
  expect(c.project().ci).toBeNull();
  expect(taskSummary(c.status)).toContain('result ❔ missing · CI ❔ unobserved');
});
it('does not reuse old decisions after a changed head or a closed/merged candidate', () => {
  const c = candidate();
  for (const disposition of ['head', 'closed', 'merged']) {
    f.pull.head.sha = disposition === 'head' ? 'b'.repeat(40) : candidateSha;
    f.pull.state = disposition === 'closed' ? 'closed' : 'open';
    f.pull.merged = disposition === 'merged';
    const result = c.project();
    expect(result.next).toContain('publish task-impl');
    if (disposition === 'head') {
      expect(result.ci?.status).toBe('stale');
      expect(result.decisions.every(d => d.decision === null)).toBe(true);
    }
  }
  c.status.progress!.refs = ['https://example.com', f.pull.html_url + '/files'];
  expect(c.project().pull).toBeNull();
});
it('requires merging the current base before delivery when the candidate is behind', () => {
  const c = candidate();
  Object.assign(f.pull, { base: { sha: 'c'.repeat(40) } });
  const original = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((...args) => String(args[1]![1]).includes('/compare/') ? JSON.stringify({ behind_by: 2 }) : original(...args));
  expect(c.project()).toMatchObject({ phase: expect.stringContaining('behind main'), next: expect.stringContaining('merge origin/main') });
  vi.mocked(execFileSync).mockImplementation((...args) => String(args[1]![1]).includes('/compare/') ? JSON.stringify({ behind_by: 0 }) : original(...args));
  expect(c.project().phase).toContain('ready');
  delete (f.pull as { base?: unknown }).base;
  expect(c.project().phase).toContain('base ancestry unknown');
});
it('requires configured decision purposes even on optional rows and ignores optional unconfigured decisions', () => {
  const c = candidate();
  c.config.outcomes = c.config.outcomes.map(row => ({ ...row, requiredForDelivery: row.source === 'result' }));
  c.status.decisions.forEach(d => { d.decision = null; });
  expect(c.project().phase).toContain('ready');
  const policy = { roles: ['reviewer'], criterion: 'review', marker: 'Review', verdicts: { positive: 'approve', negative: 'changes' }, required: 'any' as const, kind: 'agent' as const, guidance: 'code-review' as const, carryOverOnBaseMerge: true, humanHandoff: false };
  c.config.decisions = { review: policy };
  expect(c.project().next).toBe('Assign/record review (reviewer) for this head');
  c.config.decisions = { other: { ...policy, criterion: 'other' } };
  expect(c.project().phase).toContain('ready');
});
it.each([false, null, undefined])('does not report a fully approved candidate ready when mergeable is %s', mergeable => {
  const c = candidate();
  Object.assign(f.pull, { mergeable });
  const result = c.project();
  expect(result.phase).toContain(mergeable === false ? '⚠ conflicts with main' : 'mergeability unknown');
  expect(result.next).toContain(c.status.owner);
  expect(result.phase).not.toContain('ready');
});
it('leaves stale-base CI to guarded delivery instead of requesting a coordinator redispatch', () => {
  const c = candidate();
  deliveryRoute(c);
  c.config.delivery = { ...c.config.delivery, freshness: 'merge-result' };
  f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), status: 'stale', reason: 'merge_result_base_stale' });
  expect(c.project().next).toBe('shipper: run guarded deliver (refreshes base CI)');
  c.status.publication = [{ status: 'pending' }] as typeof c.status.publication;
  expect(c.project().next).toBe(c.status.next);
  c.status.publication = [];
  delete c.config.workflow;
  expect(c.project().next).toContain('Missing workflow delivery route');
});
const currentBaseCases = ['sequential', 'parallel', 'rollback'].flatMap(mode =>
  ['same-base', 'same-base-regenerated', 'old-base', 'new-merge', 'old-base-green', 'new-merge-green', 'current-green'].map(observation => ({ mode, observation })));
function matrixIdentity(observation: string, merge: string, moved: string, generated: string) {
  return {
    liveBase: ['same-base', 'same-base-regenerated', 'current-green'].includes(observation) ? previousSha : moved,
    currentMerge: observation.includes('new-merge') || observation === 'same-base-regenerated' ? generated : merge,
    green: observation.endsWith('green'),
  };
}
function matrixBoardAction(c: ReturnType<typeof candidate>, evidence: ReturnType<typeof ci.ciSnapshot>) {
  const factory = readTrackedConfig('i247.yaml');
  const contract = readinessForIssue({ ...factory.githubReadiness!, workflow: readWorkflow(factory, factory), delivery: c.config.delivery }, 8);
  const rows = contract.outcomes.map(row => ({ ...row, verdict: row.source === 'ci' && evidence.status !== 'success' ? 'unknown' : 'passed' }));
  const marks = Object.fromEntries(rows.map(row => [row.id, row.verdict]));
  const task = { ...c.status, advisory: { admission: {} }, dependencies: { complete: true, items: [] }, assignment: { active: true }, requirementsCurrent: true };
  const facts = { task, candidates: [f.pull], pull: f.pull, readiness: { rows }, integration: null, contract, ci: evidence } as unknown as Parameters<typeof rowAction>[0];
  return rowAction(facts, marks, factory, factory);
}
it.each(currentBaseCases)('routes approved $mode candidate using strict $observation CI', ({ mode, observation }) => {
  const c = candidate();
  deliveryRoute(c);
  if (mode !== 'sequential') c.config.workflow!.parallelReview = true;
  c.config.delivery = { ...c.config.delivery, freshness: 'merge-result' };
  const merge = 'c'.repeat(40), moved = 'd'.repeat(40), generated = 'e'.repeat(40);
  const { liveBase, currentMerge, green } = matrixIdentity(observation, merge, moved, generated);
  const run = { ...nativeCiEvidence().run, event: 'workflow_dispatch', status: green ? 'completed' : 'in_progress', conclusion: green ? 'success' : null, display_title: mergeResultTitle('17', merge, candidateSha, previousSha) };
  const jobs = nativeCiEvidence().jobs.map(job => ({ ...job, status: green ? 'completed' : 'in_progress', conclusion: green ? 'success' : null, completed_at: green ? job.completed_at : null,
    steps: [{ name: `Verify candidate identity · ${mergeResultTitle('17', merge, candidateSha, previousSha, false)}`, status: 'completed', conclusion: 'success' }] }));
  f.ciSpy.mockRestore();
  vi.spyOn(ciApi, 'ciApi').mockImplementation(endpoint => {
    if (endpoint.endsWith(`/commits/${candidateSha}`)) return { commit: { committer: { date: run.created_at } } };
    if (endpoint.endsWith('/pulls/17')) return { state: 'open', mergeable: true, head: { sha: candidateSha }, base: { ref: 'main', sha: previousSha }, merge_commit_sha: currentMerge };
    if (endpoint.endsWith('/branches/main')) return { commit: { sha: liveBase } };
    if (endpoint.endsWith(`/commits/${merge}`)) return { sha: merge, parents: [{ sha: previousSha }, { sha: candidateSha }] };
    if (endpoint.endsWith(`/commits/${generated}`)) return { sha: generated, parents: [{ sha: liveBase }, { sha: candidateSha }] };
    if (endpoint.includes('/matching-refs/')) return [];
    if (endpoint.includes('/runs?')) return endpoint.includes('head_sha=') && currentMerge === generated ? { total_count: 0, workflow_runs: [] } : { total_count: 1, workflow_runs: [run] };
    if (endpoint.includes('/jobs?')) return { total_count: jobs.length, jobs };
    if (endpoint.endsWith('/runs/42')) return run;
    throw new Error(endpoint);
  });
  const retained = ci.ciSnapshot(c.config, { sha: candidateSha, pr: '17', allowPreviousBase: true }); expect(retained).toMatchObject({ status: green ? 'success' : 'pending', base_sha: previousSha, run: { id: 42 }, jobs: expect.arrayContaining(jobs) });
  const approval = structuredClone(c.status.decisions); if (mode === 'rollback') delete c.config.workflow!.parallelReview;
  expect(c.status.decisions).toEqual(approval);
  const strict = ci.ciSnapshot(c.config, { sha: candidateSha, pr: '17' });
  const next = ci.ciNext({ ...strict, project: 'i247' }, f.pull.head.ref, '17');
  const projected = c.project(); const board = new Map(boardMergeObservations(c.config, [{ number: 17, head: { sha: candidateSha } }], 'i247')).get(`${candidateSha}:17`)!;
  const action = matrixBoardAction(c, board);
  expect(board).toMatchObject({ status: strict.status, base_sha: strict.base_sha, tested_sha: strict.tested_sha });
  expect(projected.ci?.status).toBe(strict.status); expect(projected.ci?.base_sha).toBe(strict.base_sha);
  if (observation === 'same-base') {
    expect(next).toMatchObject({ state: 'wait', command: null });
    expect(action).toMatchObject({ actor: 'CI operator', next: next.next });
    expect(projected.next).toBe('Observe existing exact-candidate CI; do not dispatch a duplicate; retain task-impl, review and acceptance');
  } else if (observation.startsWith('old-base')) {
    expect(next).toMatchObject({ state: 'stale-merge-base', command: null });
    expect(action).toMatchObject({ actor: 'coordinator', next: 'Run guarded deliver (refreshes base CI)' });
    expect(projected.next).toBe('shipper: run guarded deliver (refreshes base CI)');
  } else if (observation === 'current-green') {
    expect(next.state).toBe('verified-green'); expect(action.actor).toBe('coordinator');
    expect(projected.phase).toContain('ready');
  } else {
    expect(next.state).toBe('needs-ci');
    expect(next.command).toContain('ci-dispatch');
    expect(action).toMatchObject({ actor: 'CI operator', next: next.command });
    expect(projected.next).toContain('CI operator:');
    const ref = f.pull.head.ref; Object.assign(f.pull.head, { ref: undefined });
    expect(matrixBoardAction(c, board).next).toContain('Unresolved CI observation'); Object.assign(f.pull.head, { ref });
  }
  if (mode === 'parallel' && observation === 'old-base') {
    c.status.decisions[0].decision = null;
    expect(c.project().next).toContain('review');
    expect(c.project().ci?.status).toBe('stale');
  }
});
it('does not let an old pending run mask a failure observed on the current base', () => {
  const c = candidate();
  deliveryRoute(c);
  c.config.workflow!.parallelReview = true;
  c.config.delivery = { ...c.config.delivery, freshness: 'merge-result' };
  f.ciSpy.mockImplementation((_config, request) => request.allowPreviousBase
    ? { ...nativeCiEvidence(), status: 'pending', base_sha: previousSha }
    : { ...nativeCiEvidence(), status: 'failure', base_sha: 'd'.repeat(40) });
  expect(c.project().ci?.status).toBe('failure');
  expect(c.project().next).toContain('CI operator:');
  c.status.decisions[0].decision = null;
  f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect(c.project().next).toContain('inspect CI and correct the candidate');
  f.ciSpy.mockReturnValue({ ...nativeCiEvidence(), status: 'stale', reason: 'merge_result_base_stale' });
  const projected = c.project();
  expect(projected.ci?.reason).toBe('merge_result_base_stale');
  expect(projected.next).toContain('Guarded deliver obtains current-base CI');
  expect(projected.next).toContain('review');
});
