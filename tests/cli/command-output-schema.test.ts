import { expect, it } from 'vitest';
import { commandOutputSchema } from '../../src/cli/command-output-schema.js';

it('declares object outputs with additive facts, required result fields and inventory rows', () => {
  expect(commandOutputSchema('task-impl').safeParse({ command: 'task-impl', alias: 'worker', next: 'inspect', future: { fact: true } }).success).toBe(true);
  expect(commandOutputSchema('task-impl').safeParse({}).success).toBe(false);
  expect(commandOutputSchema('board').safeParse({ tasks: [] }).success).toBe(true);
  expect(commandOutputSchema('github-inventory').safeParse([{ verb: 'board', REST: 1 }]).success).toBe(true);
});
