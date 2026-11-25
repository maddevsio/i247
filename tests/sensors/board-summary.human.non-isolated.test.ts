import { expect, it } from 'vitest';
import { boardBrief, boardHumanBrief } from '../../src/sensors/board-summary.js';

const now = Date.parse('2030-01-01T12:45:00Z');
function row(issue: number, stage: string | undefined, startedAt: string | null, ready = false) {
  return { issue, stage, startedAt, labels: ['ready', 'backlog'], title: 'TASK NARRATIVE',
    facts: { advisory: { admission: { state: ready ? 'yes' : 'no' } } },
    stalled: { since: '2030-01-01T12:40:00Z', ageHours: 0.08, reaction: { reason: 'TRIAGE NARRATIVE' } } };
}
function data(tasks: ReturnType<typeof row>[]) {
  return { tasks: tasks.length, actionable: 1, openPrs: 2, stages: {}, ready: 99, waiting: 99, backlog: 99, snapshot: { tasks } };
}

it('counts each task once across overlapping labels and all started pipeline steps, showing only full-age over-norm rows', () => {
  const ci = row(2, 'ci', '2030-01-01T09:27:00Z', true);
  const input = data([row(1, 'implementation', '2030-01-01T12:00:00Z'), ci,
    row(3, 'review', '2030-01-01T12:00:00Z'), row(4, 'delivery', '2030-01-01T11:45:00Z'),
    row(5, undefined, null, true), row(6, undefined, null), ci]);
  const before = structuredClone(input);
  for (const language of ['ru-RU', 'RU-RU']) expect(boardHumanBrief(input, language, now)).toBe('Задачи\nГотовы к работе: 1 · В работе: 4 · Бэклог: 1\n⚠ Дольше нормы: 1 из 4\n#2 · шаг: CI · в работе 3 ч 18 мин при норме 1 ч');
  const english = 'Tasks\nReady: 1 · In progress: 4 · Backlog: 1\n⚠ Over norm: 1 of 4\n#2 · step: CI · working 3h 18m against 1h norm';
  for (const language of ['en-US', 'de-DE']) expect(boardHumanBrief(input, language, now)).toBe(english);
  expect(input).toEqual(before);
});

it('shows the normal ratio, including a task exactly at one hour and observed empty work', () => {
  const input = data([row(1, 'implementation', '2030-01-01T12:00:00Z'), row(2, 'review', '2030-01-01T11:45:00Z')]);
  expect(boardHumanBrief(input, 'ru', now)).toContain('В пределах нормы: 2 из 2');
  expect(boardHumanBrief(input, 'en', now)).not.toContain('#');
  expect(boardHumanBrief(data([]), 'en', now)).toContain('Within norm: 0 of 0');
});

it('does not infer unique counts or original start ages from aggregate counters, triage ages or future timestamps', () => {
  const aggregate = { tasks: 26, actionable: 7, openPrs: 2, stages: { implementation: 2 }, ready: 3, waiting: 1, backlog: 22 };
  expect(boardHumanBrief(aggregate, 'ru', now)).toContain('Готовы к работе: неизвестно · В работе: неизвестно · Бэклог: неизвестно');
  expect(boardHumanBrief(aggregate, 'en', now)).toContain('Norm: incomplete data');
  const input = data([row(1, 'ci', null), row(2, 'delivery', '2030-01-01T13:00:00Z')]);
  expect(boardHumanBrief(input, 'ru', now)).toContain('Возраст неизвестен: 2 из 2');
  expect(boardHumanBrief(input, 'en', now)).toContain('Age unknown: 2 of 2');
  expect(boardHumanBrief(data([row(3, 'review', '2030-01-01T12:00:00Z')]), 'en')).toContain('Age unknown: 1 of 1');
});

it('preserves a source-confirmed custom workflow step in over-norm rows', () => {
  const input = data([row(7, 'verification', '2030-01-01T10:00:00Z')]);
  expect(boardHumanBrief(input, 'ru', now)).toContain('#7 · шаг: verification · в работе 2 ч 45 мин');
  expect(boardHumanBrief(input, 'en', now)).toContain('#7 · step: verification · working 2h 45m');
});

it('preserves compact copy, raw counters and unlocalized workflow steps', () => {
  const input = { ...data([]), tasks: 5, stages: { implementation: 3, verification: 2 }, ready: 1, waiting: 2, backlog: 3 };
  expect(boardBrief(input, 'ru-RU')).toBe('Открытые задачи=5; разработка=3 verification=2\nГотовы=1; ожидают=2; бэклог=3; открытые PR=2');
  expect(boardBrief(input, 'de-DE')).toBe('open tasks=5; implementation=3 verification=2\nready=1; waiting=2; backlog=3; open PRs=2');
});
