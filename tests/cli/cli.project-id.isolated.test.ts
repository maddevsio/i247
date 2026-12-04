import { actors, updateState } from '../fixtures/github-update-fixture.js';
import { expect, it } from 'vitest';
import { updateGithubTask } from '../../src/task/github-update.js';
import { checkpointRequest } from '../fixtures/github-fixture.js';

it('retries from typed durable authorization without retaining the original arguments', () => {
  const f = updateState.f;
  const input = { ...checkpointRequest(f.state(), 'checkpoint-id'), progress: 'One copy of this report' };
  const update = (actor: typeof actors.implementer, request: unknown) => updateGithubTask(f.config, actor, request);
  expect(update(actors.implementer, input)).toMatchObject({ changed: true });
  const receipt = f.state().requests.find(item => item.id === input.requestId)!;
  expect(receipt.mutation).toEqual({ action: 'checkpoint' });
  expect(receipt).not.toHaveProperty('operation');
  const retry = { projectId: input.projectId, issue: 8, requestId: input.requestId, action: 'retry' };
  expect(update(actors.implementer, retry)).toMatchObject({ changed: false });
  expect(() => update(actors.coordinator, retry)).toThrow('trusted actor');
  expect(() => update(actors.implementer, { ...input, progress: 'Altered' })).toThrow('different actor or payload');
});
