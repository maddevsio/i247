import { scenario } from './task-new-fixture.js';
import { assertBudget } from './github-budget.js';
import { it } from 'vitest';
it('binds task creation including readback to transport and cost', () => {
  const s = scenario();
  assertBudget('create ready task', () => s.run());
});
