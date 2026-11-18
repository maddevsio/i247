import { expect, it } from 'vitest';
import { startupContext } from '../../src/bootstrap/bootstrap.js';
import { configuration } from '../fixtures/fixture.js';
import { roleCommands } from '../../src/cli/command-catalog.js';

it('points the coordinator to the board hint and asks the supervisor to review and override triage', () => {
  const config = configuration();
  const context = (role: string) => JSON.parse(startupContext(config, role, 'example', 'fixture'));
  expect(context('coordinator').validation.stalled).toContain('board hint');
  expect(context('supervisor').supervision.stalled).toContain('supervision tick');
  expect(context('supervisor').supervision.stalled).toContain('override with task-triage');
  expect(roleCommands(config, 'implementer').some(c => c.command === 'i247 task-triage')).toBe(false);
  for (const role of ['coordinator', 'supervisor']) expect(roleCommands(config, role).some(c => c.command === 'i247 task-triage')).toBe(true);
});
