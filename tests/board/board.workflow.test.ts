import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { expect, it, vi } from 'vitest';
import { readTrackedConfig } from '../../src/config/tracked-config.js';

it('displays alternative stages and actions through build, inspect and ship', async () => {
  const [{ projectBoard }, { renderBoard }, { boardHtml }, ci] = await Promise.all([
    import('../../src/board/board.js'), import('../../src/board/render-board.js'),
    import('../../src/board/render-html-board.js'), import('../../src/ci/ci.js'),
  ]);
  const alternative = readTrackedConfig('tests/fixtures/workflow-no-acceptor.yaml');
  const project = boardState.config.projects.example;
  const contract = alternative.projects.compact.githubReadiness!;
  Object.assign(project.githubReadiness!, { decisions: contract.decisions, taskDefaults: contract.taskDefaults });
  project.workflow = alternative.projects.compact.workflow;
  Object.assign(boardState.config.roles, alternative.roles);
  boardState.config.topology = alternative.topology;
  const inspected = owned(3, 2);
  inspected.decisionAssignments[0].role = 'inspector';
  inspected.decisions[0].role = 'inspector';
  const started = owned(1);
  started.execution = { assignmentId: started.assignment!.id, workCycle: 1, startedAt: '2026-01-01T00:00:00Z', progressedAt: null, progress: null,
    input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Build candidate' };
  boardState.issues = [issue(1, started), issue(2, owned(2, 1)), issue(3, inspected), issue(4)];
  boardState.pulls = [pull(1), pull(2), pull(3)];
  const board = projectBoard(boardState.config, 'example');
  // Issue 4 is unstarted (no execution/result), so it keeps no evidenced stage.
  expect(board.tasks.map(task => task.stage)).toEqual(['build', 'inspect', 'ship', undefined]);
  expect(board.tasks.slice(0, 3).map(task => task.next.action)).toEqual(['Publish result', 'Obtain independent review (inspector)', 'Run guarded deliver']);
  expect(renderBoard(board)).toContain('stage: inspect');
  expect(boardHtml(board)).toContain('inspect · 1 tasks');
  expect(boardHtml(board).match(/<h2>[^<]+/g)).toEqual([
    '<h2>build · 1 tasks', '<h2>inspect · 1 tasks', '<h2>ship · 1 tasks', '<h2>done · 0 tasks',
  ]);
  expect(boardHtml(board, true).match(/<span>[^<]+<\/span><svg/g)).toEqual(
    ['build', 'inspect', 'ship', 'done'].map(id => `<span>${id}</span><svg`),
  );
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'pending' });
  const pending = projectBoard(boardState.config, 'example');
  expect(pending.tasks[1].stage).toBe('build');
  expect(pending.tasks[1].next.action).toBe('Inspect current-head CI');
  expect(pending.tasks[1].readiness!.blockers.find(row => row.criterion.startsWith('TASK-'))!.criterion).toContain('TASK-CHECK');
});
