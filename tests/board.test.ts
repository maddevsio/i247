import * as ownerBoardFixture from './board-fixture.js';
import { expect, it, vi } from 'vitest';
import * as ownerBoard from '../src/board.js';
import * as ci from '../src/ci.js';
import * as ownerOutputBoard from '../src/output/board.js';
import * as ownerFixture from './fixture.js';
import * as ownerGithubFixture from './github-fixture.js';

it('aggregates the complete workflow with one read per collection and unique CI head', () => {
  const started = ownerBoardFixture.owned(2);
  started.execution = { assignmentId: started.assignment!.id, workCycle: 1, startedAt: ownerGithubFixture.bodyTime, progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Implement candidate' };
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1), ownerBoardFixture.issue(2, started), ...[3, 4, 5, 6].map(n => ownerBoardFixture.issue(n, ownerBoardFixture.owned(n, n - 3))), ownerBoardFixture.issue(7, null, ownerBoardFixture.header('#8')), ownerBoardFixture.issue(8), ownerBoardFixture.issue(9, null, ownerBoardFixture.body, 'closed')];
  ownerBoardFixture.boardState.pulls = [3, 4, 5, 6].map(n => ownerBoardFixture.pull(n));
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example', Date.parse(ownerGithubFixture.bodyTime));
  board.tasks.sort((a, b) => a.issue - b.issue);
  expect(board.tasks.map(t => t.next.action)).toEqual(['Verify admission and assign implementer', 'Implement candidate', 'Publish task-result (CI green)',
    'Obtain independent review', 'Obtain independent acceptance', 'Run guarded deliver', 'Wait for dependencies; inspect task-status', 'Verify admission and assign implementer']);
  expect(board.tasks[6].dependencies.items[0].satisfied).toBe(false);
  expect(board.tasks[5].readiness?.blockers).toContainEqual(expect.objectContaining({ criterion: 'Base ancestry unknown' }));
  expect(ownerBoardFixture.boardState.calls).toHaveLength(2);
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(1);
  const text = ownerOutputBoard.renderBoard(board);
  expect(text).toContain('(started)'); expect(text).toContain('PR#103@aaaaaaaa');
  expect(text.split('\n').filter(line => line.startsWith('#')).length).toBe(board.tasks.length + board.actionable.length);
});

it('preserves unknown sources, dependencies, conflicts, stale evidence and publication retries', () => {
  const stale = ownerBoardFixture.owned(4, 1);
  const retry = ownerBoardFixture.owned(5); ownerBoardFixture.receipt(retry, 'uncertain'); retry.requests[0].publication!.status = 'pending'; retry.requests[0].publication!.error = 'Uncertain';
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, null, null), ownerBoardFixture.issue(2, null, ownerBoardFixture.header('#99')), ownerBoardFixture.issue(3, ownerBoardFixture.owned(3)), ownerBoardFixture.issue(4, stale, ownerBoardFixture.body + '\nChanged'), ownerBoardFixture.issue(5, retry),
    ownerBoardFixture.issue(6, null, ownerBoardFixture.header('#7')), ownerBoardFixture.issue(7, null, ownerBoardFixture.body, 'closed'), { ...ownerBoardFixture.issue(88), pull_request: {} }];
  ownerBoardFixture.boardState.pulls = [ownerBoardFixture.pull(3), { ...ownerBoardFixture.pull(3), number: 200 }, ownerBoardFixture.pull(4)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  board.tasks.sort((a, b) => a.issue - b.issue);
  expect(board.tasks).toHaveLength(6);
  expect(board.tasks[0].next.action).toContain('not a factory task'); expect(board.tasks[1].dependencies.items[0].state).toBe('unknown');
  expect(board.tasks[2].next.action).toContain('multiple'); expect(board.tasks[3].next.action).toContain('task-reconcile');
  expect(board.tasks[4].next.action).toContain('retry the same command'); expect(board.tasks[5].actionable).toBe(true);
});

it('routes failed CI, draft delivery and absent owner facts conservatively', () => {
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1)), ownerBoardFixture.issue(2, ownerBoardFixture.owned(2, 1)), ownerBoardFixture.issue(3, ownerBoardFixture.owned(3, 3)), ownerBoardFixture.issue(4, null)];
  ownerBoardFixture.boardState.pulls = [ownerBoardFixture.pull(1), ownerBoardFixture.pull(2), ownerBoardFixture.pull(3, true), ownerBoardFixture.pull(4)];
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...ownerFixture.nativeCiEvidence(), status: 'failure' });
  let board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].next.action).toContain('after CI'); expect(board.tasks[1].next.action).toContain('CI');
  expect(board.tasks[3].next.actor).toBe('coordinator');
  vi.mocked(ci.ciSnapshot).mockReturnValue(ownerFixture.nativeCiEvidence());
  board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example'); expect(board.tasks[2].next.action).toContain('draft');
});

it('links canonical candidate evidence even when PR prose is absent', () => {
  const state = ownerBoardFixture.owned(1, 1);
  const candidate = { ...ownerBoardFixture.pull(1), body: null };
  state.progress!.evidence = [candidate.html_url];
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, state), ownerBoardFixture.issue(2, null, null)];
  ownerBoardFixture.boardState.pulls = [candidate, ownerBoardFixture.pull(2)];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].pr?.number).toBe(candidate.number);
  expect(board.tasks[1].marks['TASK-RESULT']).toBe('unknown');
});

it('respects configured decisions that make an otherwise optional criterion required', () => {
  const settings = ownerBoardFixture.boardState.config.projects.example.githubReadiness!;
  settings.taskDefaults!.outcomes.find(row => row.id === 'TASK-REVIEW')!.requiredForDelivery = false;
  settings.decisions = { audit: { roles: ['reviewer'], criterion: 'TASK-REVIEW', marker: 'Audit',
    verdicts: { positive: 'approve', negative: 'changes' }, humanHandoff: false, required: 'any', kind: 'agent', guidance: 'code-review' } };
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1, 1))]; ownerBoardFixture.boardState.pulls = [ownerBoardFixture.pull(1)];
  expect(ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example').tasks[0].next.action).toContain('review');
});

it('routes an otherwise complete conflicting candidate to its implementer before delivery', () => {
  const candidate = ownerBoardFixture.pull(1);
  candidate.mergeable = false;
  candidate.mergeable_state = 'dirty';
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1, 3))];
  ownerBoardFixture.boardState.pulls = [candidate];
  const board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].next).toEqual({ actor: 'implementer-1',
    action: '⚠ conflicts with main: merge origin/main and resolve conflicts; rerun CI, task-result' });
  expect(board.tasks[0].actionable).toBe(true);
});
it('keeps unlinked null PR bodies and novel integration states conservative without CI fanout', () => {
  ownerBoardFixture.boardState.issues = [ownerBoardFixture.issue(1, ownerBoardFixture.owned(1, 1))];
  ownerBoardFixture.boardState.pulls = [{ ...ownerBoardFixture.pull(1), mergeable_state: 'new_state' }, { ...ownerBoardFixture.pull(2), body: null }];
  let board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].readiness?.wait).toContain('mergeability unknown');
  ownerBoardFixture.boardState.config.projects.example.githubReadiness!.taskDefaults!.outcomes = ownerBoardFixture.boardState.config.projects.example.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source !== 'ci');
  vi.mocked(ci.ciSnapshot).mockClear();
  board = ownerBoard.projectBoard(ownerBoardFixture.boardState.config, 'example');
  expect(board.tasks[0].pr?.number).toBe(101);
  expect(ci.ciSnapshot).not.toHaveBeenCalled();
});
