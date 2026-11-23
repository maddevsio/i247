import { expect, it } from 'vitest';
import { commandOutputSchema } from '../../src/cli/command-output-schema.js';

it('declares object outputs with additive facts, required result fields and inventory rows', () => {
  expect(commandOutputSchema('task-impl').safeParse({ command: 'task-impl', alias: 'worker', next: 'inspect', future: { fact: true } }).success).toBe(true);
  expect(commandOutputSchema('task-impl').safeParse({}).success).toBe(false);
  expect(commandOutputSchema('board').safeParse({ tasks: [] }).success).toBe(true);
  expect(commandOutputSchema('github-inventory').safeParse([{ verb: 'board', REST: 1 }]).success).toBe(true);
});

it('requires honest local finding results and distinguishes unknown from observed empty inventory', () => {
  const schema = commandOutputSchema('finding');
  expect(schema.safeParse({ number: 142, html_url: 'https://github.com/org/repo/issues/142' }).success).toBe(false);
  const unknown = { status: 'unknown', reason: 'Managed state absent', counts: null, items: [], observations: [] };
  expect(schema.parse(unknown)).toEqual(unknown);
  expect(schema.safeParse({ ...unknown, counts: { total: 0 } }).success).toBe(false);
});
