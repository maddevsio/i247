import { expect, it } from 'vitest';
import { boardBrief } from '../../src/sensors/board-summary.js';

function row(issue: number, stage: string | undefined, startedAt: string | null, ready = false) {
  return { issue, stage, startedAt, labels: ['ready', 'backlog'], title: 'TASK NARRATIVE',
    facts: { advisory: { admission: { state: ready ? 'yes' : 'no' } } },
    stalled: { since: '2030-01-01T12:40:00Z', ageHours: 0.08, reaction: { reason: 'TRIAGE NARRATIVE' } } };
}
function data(tasks: ReturnType<typeof row>[]) {
  return { tasks: tasks.length, actionable: 1, openPrs: 2, stages: {}, ready: 99, waiting: 99, backlog: 99, snapshot: { tasks } };
}

it('preserves compact copy, raw counters and unlocalized workflow steps', () => {
  const input = { ...data([]), tasks: 5, stages: { implementation: 3, verification: 2 }, ready: 1, waiting: 2, backlog: 3 };
  expect(boardBrief(input, 'ru-RU')).toBe('Открытые задачи=5; разработка=3 verification=2\nГотовы=1; ожидают=2; бэклог=3; открытые PR=2');
  expect(boardBrief(input, 'de-DE')).toBe('open tasks=5; implementation=3 verification=2\nready=1; waiting=2; backlog=3; open PRs=2');
});
