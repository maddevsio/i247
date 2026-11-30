import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { expect, it, vi } from 'vitest';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { boardSensor, boardBrief, boardHumanBrief } from '../../src/sensors/board-summary.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { checkpointState } from '../fixtures/github-fixture.js';

it('summarizes only open tasks, all open PRs and configured state labels from the bulk board', async () => {
  const [ci, fixtures] = await Promise.all([import('../../src/ci/ci.js'), import('../fixtures/fixture.js')]);
  const project = boardState.config;
  const tracked = readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml');
  project.workflow = tracked.workflow;
  project.githubReadiness!.decisions = tracked.githubReadiness!.decisions;
  project.policy.taskReadyLabel = 'Ready-now';
  boardState.issues = [issue(1, owned(1)), issue(2, owned(2, 1)), issue(3, owned(3, 3)),
    { ...issue(4), labels: [{ name: 'READY-NOW' }] },
    { ...issue(5), labels: [{ name: 'waiting' }] }, { ...issue(6), labels: [{ name: 'backlog' }] },
    issue(7, null, undefined, 'closed')];
  boardState.pulls = [pull(1), pull(2), pull(3), pull(99)];
  const report = await sense(boardState.config, 'example', 'board');
  expect(report.sensors[0].data).toMatchObject({ tasks: 6, openPrs: 4, ready: 1, waiting: 1, backlog: 1 });
  expect(report.sensors[0].data).toMatchObject({ stages: { implementation: 1, ci: 0, review: 1, delivery: 1 } });
  expect(boardState.calls).toHaveLength(3);
  expect(boardState.calls.every(call => call === 'graphql')).toBe(true);
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...fixtures.nativeCiEvidence(), status: 'failure' });
  expect(boardSensor.read(boardState.config, 'example').stages).toMatchObject({ ci: 1, review: 1 });
  project.sensors = { board: sensorConfigSchema.parse({ thresholds: [{ path: 'tasks', above: 0 }] }) };
  expect(renderSense(await sense(boardState.config, 'example', 'board'))).toContain('act-now=yes');
});

it('reports observed zero and names every configured stage without task detail', () => {
  const data = boardSensor.read(boardState.config, 'example');
  expect(data).toMatchObject({ tasks: 0, openPrs: 0, stages: { implementation: 0, ci: 0, review: 0, delivery: 0 }, ready: 0, waiting: 0, backlog: 0 });
  expect(boardBrief(data)).toContain('open tasks=0');
  expect(boardBrief({ ...data, stages: { implementation: 2, audit: 1 } }, 'ru')).toContain('разработка=2 audit=1');
});

it('counts only evidenced work stages while readiness labels remain independent', async () => {
  const [{ projectBoard }, { renderBoard }, trackedConfig, boardCiModule, fixtures] = await Promise.all([
    import('../../src/board/board.js'), import('../../src/board/render-board.js'),
    import('../../src/config/tracked-config.js'), import('../../src/board/board-ci.js'), import('../fixtures/fixture.js'),
  ]);
  const tracked = trackedConfig.readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml');
  const project = boardState.config;
  project.workflow = tracked.workflow;
  project.githubReadiness!.decisions = tracked.githubReadiness!.decisions;
  project.policy.taskReadyLabel = 'ready';
  project.policy.taskWaitingLabel = 'waiting';
  project.policy.taskBacklogLabel = 'backlog';
  const start = (state: ReturnType<typeof owned>, startedAt: string) => {
    state.execution = { assignmentId: state.assignment!.id, workCycle: 1, startedAt, progressedAt: null, progress: null,
      input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Implement candidate' };
    return state;
  };
  const assigned = checkpointState(boardState.config, owned(12));
  const waitingStarted = start(owned(16), '2026-01-01T01:00:00Z');
  const ciHead = 'c'.repeat(40);
  const ciState = owned(14, 1);
  ciState.progress!.sha = ciHead;
  ciState.requests.find(request => request.id === 'result')!.publication!.sha = ciHead;
  boardState.issues = [
    { ...issue(10), labels: [{ name: 'backlog' }] },
    { ...issue(11), labels: [{ name: 'ready' }] },
    issue(12, assigned),
    issue(13, start(owned(13), '2026-01-01T00:00:00Z')),
    issue(14, ciState),
    issue(15, owned(15, 1)),
    { ...issue(16, waitingStarted), labels: [{ name: 'waiting' }] },
    { ...issue(17), labels: [{ name: 'waiting' }] },
  ];
  boardState.pulls = [{ ...pull(14), head: { sha: ciHead, ref: 'feature' } }, pull(15)];
  vi.mocked(boardCiModule.boardCi).mockImplementation((_settings, sha) => sha === ciHead
    ? { ...fixtures.nativeCiEvidence(), status: 'pending' } : fixtures.nativeCiEvidence());
  const board = projectBoard(boardState.config, 'example');
  const stages = Object.fromEntries((board.workflowStages ?? []).map(stage => [stage, board.tasks.filter(task => task.stage === stage).length]));
  expect(stages).toEqual({ implementation: 2, ci: 0, review: 2, delivery: 0, done: 0 });
  expect(board.tasks.filter(task => !task.stage).map(task => task.issue)).toEqual([10, 11, 12, 17]);
  expect(board.tasks.find(task => task.issue === 16)).toMatchObject({ stage: 'implementation', labels: ['waiting'] });
  expect(board.tasks.find(task => task.issue === 17)!.stage).toBeUndefined();
  const data = boardSensor.read(boardState.config, 'example');
  expect(data).toMatchObject({ tasks: 8, ready: 5, waiting: 2, backlog: 1, stages });
  expect(renderBoard(board)).toContain('#13 Task 13 Title');
  expect(renderBoard(board)).toContain('stage: review');
  expect(boardHumanBrief(data, 'en')).toContain('Ready: 2 · In progress: 4 · Backlog: 2');
  expect(boardHumanBrief(data, 'en')).not.toContain('may overlap');
});
