import { expect, it } from 'vitest';
import { taskText } from '../../src/task/task-template.js';
import { english } from '../../src/config/task-headings.js';
import { configuration } from '../fixtures/fixture.js';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
it('requires the configured local quality gate and keeps exact-head CI and review mandatory', () => {
  const task = '## Problem / goal\nGoal\n## In scope\nScope\n## Out of scope\nExcluded\n## Acceptance criteria\n- [ ] **AC-01** — make quick and CI check green on the head SHA; independent review.';
  expect(taskText(task, english, undefined, 'quick')).toBe(task);
  expect(() => taskText(task, english)).toThrow('make check');
  expect(() => taskText(task.replace('make quick', 'make check'), english, undefined, 'quick')).toThrow('make quick');
  const config = configuration(); config.ci.localCheck = 'quick';
  const briefing = startupContext(config, 'implementer', 'example');
  expect(briefing).toContain('Run make quick');
  expect(briefing).toContain("Exact-SHA CI must pass the project's configured gate");
});
