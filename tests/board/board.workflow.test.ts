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
