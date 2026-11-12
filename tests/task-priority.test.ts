import { expect, it } from 'vitest';
import { rankedPriorities, requestedPriority, taskPriority, deliveryBlocker } from '../src/task-priority.js';
import { configuration } from './fixture.js';
import { parseConfig } from '../src/config.js';

it('orders rank descending with stable ties and derives missing ranks from position', () => {
  const config = configuration();
  const defaults = parseConfig({ ...config, projects: { sample: { ...config.projects.sample, priorities: undefined } } }).projects.sample.priorities;
  const priorities = [...defaults, { name: 'custom', rank: 90 }, { name: 'tie', rank: 80 }, { name: 'legacy' }];
  expect(rankedPriorities(priorities).map(value => value.name)).toEqual(['critical', 'custom', 'high', 'tie', 'medium', 'low', 'legacy']);
  expect(requestedPriority(priorities, undefined)).toBe('critical');
  expect(taskPriority(priorities, ['priority:high', 'PRIORITY:CUSTOM'])).toBe('custom');
  expect(deliveryBlocker(['critical', 'low'], ['priority:low'], [{ number: 8, state: 'open', labels: [{ name: 'priority:critical' }] }])).toBeNull();
  expect(deliveryBlocker(defaults, ['priority:critical'], [])).toBeNull();
  expect(deliveryBlocker(defaults, [], [{ number: 1, state: 'closed', labels: [] }, { number: 2, state: 'open', pull_request: {}, labels: [{ name: 'priority:critical' }] }])).toBeNull();
});

it('resolves defaults and legacy labels by configured order and refuses malformed requests', () => {
  const priorities = ['high', 'medium', 'low'];
  expect(requestedPriority(priorities, undefined)).toBe('high');
  for (const value of [true, false, '', 'unknown']) expect(() => requestedPriority(priorities, value)).toThrow('PRIORITY must be');
  expect(taskPriority(priorities, ['priority:low', 'priority:high', 'custom'])).toBe('high');
  expect(taskPriority(priorities, [])).toBe('unprioritized');
  expect(taskPriority(priorities, ['Priority:High'])).toBe('high');
  expect(taskPriority(priorities, ['PRIORITY:LOW', 'priority:MeDiUm'])).toBe('medium');
});
