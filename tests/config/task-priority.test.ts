import { expect, it } from 'vitest';
import { rankedPriorities, requestedPriority } from '../../src/config/task-priority.js';
import { configuration } from '../fixtures/fixture.js';
import { parseConfig } from '../../src/config/config.js';

it('orders rank descending with stable ties and derives missing ranks from position', () => {
  const config = configuration();
  const defaults = parseConfig({ ...config, projects: { example: { ...config.projects.example, priorities: undefined } } }).projects.example.priorities;
  const priorities = [...defaults, { name: 'custom', rank: 90 }, { name: 'tie', rank: 80 }, { name: 'legacy' }];
  expect(rankedPriorities(priorities).map(value => value.name)).toEqual(['critical', 'custom', 'high', 'tie', 'medium', 'low', 'legacy']);
  expect(requestedPriority(priorities, undefined)).toBe('critical');
});

it('resolves defaults and legacy labels by configured order and refuses malformed requests', () => {
  const priorities = ['high', 'medium', 'low'];
  expect(requestedPriority(priorities, undefined)).toBe('high');
  for (const value of [true, false, '', 'unknown']) expect(() => requestedPriority(priorities, value)).toThrow('PRIORITY must be');
});
