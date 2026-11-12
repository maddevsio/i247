import { expect, it } from 'vitest';
import { requestedPriority, taskPriority } from '../src/task-priority.js';

it('resolves defaults and legacy labels by configured order and refuses malformed requests', () => {
  const priorities = ['high', 'medium', 'low'];
  expect(requestedPriority(priorities, undefined)).toBe('high');
  for (const value of [true, false, '', 'unknown']) expect(() => requestedPriority(priorities, value)).toThrow('PRIORITY must be');
  expect(taskPriority(priorities, ['priority:low', 'priority:high', 'custom'])).toBe('conflict');
  expect(taskPriority(priorities, [])).toBe('unprioritized');
  expect(taskPriority(priorities, ['Priority:High'])).toBe('high');
  expect(taskPriority(priorities, ['PRIORITY:LOW', 'priority:MeDiUm'])).toBe('conflict');
});
