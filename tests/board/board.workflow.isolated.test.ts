import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { beforeEach, expect, it, vi } from 'vitest';
import { checkpointState } from '../fixtures/github-fixture.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

beforeEach(() => {
  const alternative = readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  const project = boardState.config;
  const contract = alternative.githubReadiness!;
  Object.assign(project.githubReadiness!, { decisions: contract.decisions, taskDefaults: contract.taskDefaults });
  project.workflow = alternative.workflow;
  Object.assign(boardState.config.roles, alternative.roles);
  boardState.config.topology = alternative.topology;
});

it('displays alternative stages and actions through build, inspect and ship', async () => {
  const [{ projectBoard }, { renderBoard }, ci] = await Promise.all([
    import('../../src/board/board.js'), import('../../src/board/render-board.js'),
    import('../../src/ci/ci.js'),
  ]);
  const inspected = owned(3, 2);
  inspected.decisionAssignments[0].role = 'inspector';
  inspected.decisions[0].role = 'inspector';
  boardState.issues = [issue(1, owned(1)), issue(2, owned(2, 1)), issue(3, inspected), issue(4)];
  boardState.pulls = [pull(1), pull(2), pull(3)];
  const board = projectBoard(boardState.config, 'example');
  // Issue 4 is unstarted (no execution/result), so it keeps no evidenced stage.
  expect(board.tasks.map(task => task.stage)).toEqual(['build', 'inspect', 'ship', undefined]);
  expect(board.tasks.slice(0, 3).map(task => task.next.action)).toEqual(['Publish result', 'Obtain independent review (inspector)', 'Run guarded deliver']);
  expect(board.tasks.map(task => task.next.actor)).toEqual(['implementer-1', 'lead', 'lead', 'lead']);
  expect(renderBoard(board)).toContain('stage: inspect');
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'pending' });
  const pending = projectBoard(boardState.config, 'example');
  expect(pending.tasks[1].stage).toBe('build');
  expect(pending.tasks[1].next.action).toBe('Inspect current-head CI');
  expect(pending.tasks[1].readiness!.blockers.find(row => row.criterion.startsWith('TASK-'))!.criterion).toContain('TASK-CHECK');
  boardState.config.workflow!.stages.inspect.requires = ['TASK-IMPL'];
  const parallel = projectBoard(boardState.config, 'example');
  expect(parallel.tasks[1].next.action).toBe('Obtain independent review (inspector)');
  expect(parallel.tasks[0].next.action).toBe('Publish result');
  const incomplete = owned(2, 1);
  incomplete.progress!.outcomes![0].verdict = 'failed';
  boardState.issues[1] = issue(2, incomplete);
  expect(projectBoard(boardState.config, 'example').tasks[1].next.action).toBe('Publish result');
  boardState.issues[1] = issue(2, owned(2, 1));
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'failure' });
  expect(projectBoard(boardState.config, 'example').tasks[1].next.action).toMatch(/inspect current CI failure.*Obtain independent review/);
  const changes = owned(2, 2);
  changes.decisionAssignments[0].role = 'inspector';
  changes.decisions[0].role = 'inspector';
  changes.decisions[0].verdict = 'failed';
  boardState.issues[1] = issue(2, changes);
  expect(projectBoard(boardState.config, 'example').tasks[1].next).toEqual({ actor: 'implementer-2', action: 'Correct candidate and publish task-impl for the new head' });
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'pending' });
  boardState.config.workflow!.stages.inspect.requires = ['TASK-IMPL', 'TASK-CHECK'];
  expect(projectBoard(boardState.config, 'example').tasks[1].next).toEqual({ actor: 'implementer-2', action: 'Correct candidate and publish task-impl for the new head' });
});

it('keeps the configured CI route when there is no review purpose', async () => {
  const [{ projectBoard }, ci] = await Promise.all([import('../../src/board/board.js'), import('../../src/ci/ci.js')]);
  const config = boardState.config;
  config.workflow!.stages.inspect.requires = ['TASK-IMPL'];
  config.githubReadiness!.decisions!.audit = config.githubReadiness!.decisions!.review;
  config.workflow!.stages.inspect.owner = { decision: 'audit' };
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [pull(1)];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'pending' });
  expect(projectBoard(config, 'example').tasks[0].next.action).toBe('Inspect current-head CI');
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  expect(projectBoard(config, 'example').tasks[0].next.action).toBe('Obtain independent review (inspector)');
});

it('routes missing merge-result observation to CI without declaring it green', async () => {
  const [{ projectBoard }, observations] = await Promise.all([import('../../src/board/board.js'), import('../../src/board/board-merge-observation.js')]);
  boardState.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [{ ...pull(1), base: { sha: 'b'.repeat(40), ref: 'main' } }];
  vi.mocked(observations.boardMergeObservations).mockReturnValue([]);
  expect(projectBoard(boardState.config, 'example').tasks[0]).toMatchObject({ marks: { 'TASK-CHECK': 'unknown' }, next: { actor: 'CI operator' } });
});

it.each(['sequential', 'rollback'])('offers admitted review after retained green in %s mode', async mode => {
  const [{ projectBoard }, ci] = await Promise.all([import('../../src/board/board.js'), import('../../src/ci/ci.js')]);
  boardState.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  if (mode === 'rollback') boardState.config.workflow!.stages.inspect.requires = ['TASK-IMPL'];
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [{ ...pull(1), base: { sha: 'b'.repeat(40), ref: 'main' } }];
  if (mode === 'rollback') boardState.config.workflow!.stages.inspect.requires = ['TASK-IMPL', 'TASK-CHECK'];
  const evidence = { ...nativeCiEvidence(), identity: 'merge-result' as const, pr: '101', base_sha: 'b'.repeat(40) };
  vi.mocked(ci.ciSnapshot).mockImplementation((_settings, request) => request.allowPreviousBase ? evidence : { ...evidence, status: 'stale', reason: 'merge_result_base_stale' });
  const row = projectBoard(boardState.config, 'example').tasks[0];
  expect(row.marks['TASK-CHECK']).not.toBe('passed');
  expect(row.stage).toBe('inspect');
  expect(row.next.action).toBe('Obtain independent review (inspector)');
  vi.mocked(ci.ciSnapshot).mockImplementation((_settings, request) => request.allowPreviousBase ? evidence : { ...evidence, status: 'failure' });
  const failed = projectBoard(boardState.config, 'example').tasks[0];
  expect(failed.stage).toBe('inspect');
  expect(failed.next.action).toMatch(/inspect current CI failure.*Obtain independent review/);
  const incomplete = owned(1, 1);
  incomplete.progress!.outcomes![0].verdict = 'failed';
  boardState.issues = [issue(1, incomplete)];
  expect(projectBoard(boardState.config, 'example').tasks[0].next.action).toBe('Publish result');
});

it('routes an unmet declared prerequisite before a decision', async () => {
  const { projectBoard } = await import('../../src/board/board.js');
  const config = boardState.config;
  config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'EXTRA', meaning: 'Extra decision', source: 'decision', next: 'Obtain extra decision', requiredForDelivery: false });
  config.githubReadiness!.decisions!.audit = { ...config.githubReadiness!.decisions!.review, criterion: 'EXTRA' };
  config.workflow!.stages.inspect.requires = ['TASK-IMPL', 'EXTRA'];
  boardState.issues = [issue(1, owned(1, 1))];
  boardState.pulls = [pull(1)];
  expect(projectBoard(config, 'example').tasks[0]).toMatchObject({ stage: 'build', next: { action: 'Obtain independent audit (inspector)' } });
  await moveBase();
  expect(projectBoard(config, 'example').tasks[0]).toMatchObject({ stage: 'build', next: { action: 'Obtain independent audit (inspector)' } });
  config.workflow!.stages.inspect.requires = ['TASK-IMPL', 'TASK-CHECK'];
  expect(projectBoard(config, 'example').tasks[0].next.action).toBe('Obtain independent review (inspector)');
});

async function moveBase() {
  const ci = await import('../../src/ci/ci.js');
  boardState.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  boardState.pulls = [{ ...pull(1), base: { sha: 'b'.repeat(40), ref: 'main' } }];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'stale', reason: 'merge_result_base_stale' });
}

function approvedCandidate() {
  const approved = owned(1, 2);
  for (const row of [approved.decisionAssignments[0], approved.decisions[0]]) Object.assign(row, { role: 'inspector' });
  boardState.issues = [issue(1, approved)];
}

it('routes missing delivery evidence even when its outcome has no stage', async () => {
  const { projectBoard } = await import('../../src/board/board.js');
  const config = boardState.config;
  config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'SIGNED', meaning: 'Signed result', source: 'result', next: 'Publish signed result', requiredForDelivery: false });
  config.workflow!.stages.ship.requires = ['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW', 'SIGNED'];
  approvedCandidate();
  boardState.pulls = [pull(1)];
  expect(projectBoard(config, 'example').tasks[0].next.action).toBe('Publish signed result');
  await moveBase();
  expect(projectBoard(config, 'example').tasks[0].next.action).toBe('Publish signed result');
});

it.each(['sequential', 'parallel', 'rollback'])('routes current CI ownership for approved %s candidates', async mode => {
  const [{ projectBoard }, ci] = await Promise.all([import('../../src/board/board.js'), import('../../src/ci/ci.js')]);
  boardState.config.githubReadiness!.delivery = { freshness: 'merge-result' };
  if (mode !== 'sequential') boardState.config.workflow!.stages.inspect.requires = ['TASK-IMPL'];
  approvedCandidate();
  boardState.pulls = [{ ...pull(1), base: { sha: 'b'.repeat(40), ref: 'main' } }];
  if (mode === 'rollback') boardState.config.workflow!.stages.inspect.requires = ['TASK-IMPL', 'TASK-CHECK'];
  const snapshot = { ...nativeCiEvidence(), identity: 'merge-result' as const, pr: '101', base_sha: 'b'.repeat(40), tested_sha: 'c'.repeat(40) };
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...snapshot, status: 'stale', reason: 'merge_result_base_stale' });
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'lead', action: 'Run guarded deliver (refreshes base CI)' });
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...snapshot, status: 'no-run', reason: 'no_matching_run', run: null });
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'CI operator', action: asymmetric.stringContaining('ci-dispatch') });
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...snapshot, status: 'pending', reason: 'not_terminal' });
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'CI operator', action: asymmetric.stringContaining('do not dispatch a duplicate') });
  for (const status of ['failure', 'cancelled'] as const) {
    vi.mocked(ci.ciSnapshot).mockReturnValue({ ...snapshot, status, reason: 'job_failed' });
    expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'CI operator', action: asymmetric.stringContaining('--log-failed') });
  }
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...snapshot, status: 'failure', reason: 'pr_conflicts' });
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'CI operator', action: asymmetric.stringContaining('Resolve the base integration') });
  if (!(mode === 'parallel')) {
    return;
  }

  boardState.issues = [issue(1, owned(1, 1))];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...snapshot, status: 'failure', reason: 'job_failed' });
  expect(projectBoard(boardState.config, 'example').tasks[0].next).toEqual({ actor: 'lead', action: asymmetric.stringMatching(/inspect current CI failure.*Obtain independent review/) });
});

it('keeps a null checkpoint record and its row out of active stages', async () => {
  const { projectBoard } = await import('../../src/board/board.js');
  const state = checkpointState(boardState.config, owned(8));
  expect(state.execution).toMatchObject({ startedAt: null, progressedAt: null, progress: null });
  boardState.issues = [issue(8, state)];
  boardState.pulls = [];
  const board = projectBoard(boardState.config, 'example');
  expect(board.tasks[0].stage).toBeUndefined();
});
