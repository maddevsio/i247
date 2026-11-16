import { expect, it, vi } from 'vitest';
import { boardState, issue, owned, pull } from '../fixtures/board-fixture.js';
import { boardSensor, boardBrief, boardHumanBrief } from '../../src/sensors/board-summary.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { sense, renderSense } from '../../src/sensors/sense.js';

it('summarizes only open tasks, all open PRs and configured state labels from the bulk board', async () => {
  const [configOwner, ci, fixtures] = await Promise.all([
    import('../../src/config/tracked-config.js'), import('../../src/ci/ci.js'), import('../fixtures/fixture.js'),
  ]);
  const project = boardState.config.projects.example;
  const tracked = configOwner.readTrackedConfig('i247.yaml').projects.i247;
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
  expect(report.sensors[0].data).toMatchObject({ stages: { implementation: 4, ci: 0, review: 1, delivery: 1 } });
  expect(boardState.calls).toHaveLength(3);
  expect(boardState.calls.every(call => call === 'graphql')).toBe(true);
  vi.mocked(ci.ciSnapshot).mockReturnValue({ ...fixtures.nativeCiEvidence(), status: 'failure' });
  expect(boardSensor.read(boardState.config, 'example').stages.ci).toBe(2);
  project.sensors = { board: sensorConfigSchema.parse({ thresholds: [{ path: 'tasks', above: 0 }] }) };
  expect(renderSense(await sense(boardState.config, 'example', 'board'))).toContain('act-now=yes');
});

it('reports observed zero and names every configured stage without task detail', () => {
  const data = boardSensor.read(boardState.config, 'example');
  expect(data).toMatchObject({ tasks: 0, openPrs: 0, stages: { implementation: 0, ci: 0, review: 0, delivery: 0 }, ready: 0, waiting: 0, backlog: 0 });
  expect(boardBrief(data)).toContain('open tasks=0');
  expect(boardBrief({ ...data, stages: { implementation: 2, audit: 1 } }, 'ru')).toContain('разработка=2 audit=1');
});

it('renders the owner board block with colons, two-column stage pairs and localized labels', () => {
  const data = { tasks: 26, actionable: 7, openPrs: 2,
    stages: { implementation: 25, ci: 0, review: 1, delivery: 0, done: 0 }, ready: 3, waiting: 1, backlog: 22 };
  expect(boardHumanBrief(data, 'ru')).toBe(`Задачи · открыто 26
Разработка: 25 · Ревью: 1
CI: 0 · Доставка: 0
Завершено: 0
Готовы: 3 · Ожидают: 1
Бэклог: 22 · Открытые PR: 2`);
  expect(boardHumanBrief(data, 'en')).toBe(`Board · open 26
Implementation: 25 · Review: 1
CI: 0 · Delivery: 0
Done: 0
Ready: 3 · Waiting: 1
Backlog: 22 · Open PRs: 2`);
  expect(boardHumanBrief({ ...data, tasks: 3, stages: { implementation: 2, ci: 1, audit: 1 } }, 'ru')).toBe(`Задачи · открыто 3
Разработка: 2 · audit: 1
CI: 1
Готовы: 3 · Ожидают: 1
Бэклог: 22 · Открытые PR: 2`);
  expect(boardHumanBrief({ ...data, tasks: 1, stages: { implementation: 1, ci: 0, review: 0, delivery: 0, done: 0, cancelled: 0 } }, 'ru')).toContain('Завершено: 0 · cancelled: 0');
});
