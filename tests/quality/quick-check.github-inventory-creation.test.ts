import { scenario } from '../fixtures/task-new-fixture.js';
import { assertBudget } from '../fixtures/github-budget.js';
import { it } from 'vitest';
it('binds task creation including readback to transport and cost', async () => {
  const s = scenario();
  await assertBudget('create ready task', () => s.run());
});
