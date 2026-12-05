import { expect, it } from 'vitest';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { configuration } from '../fixtures/fixture.js';
import { roleCommands } from '../../src/cli/command-catalog.js';

it('points the coordinator to the board hint and asks the supervisor to review and override triage', () => {
  const config = configuration();
  const context = (role: string) => readStartupBriefing(startupContext(config, role, 'example', 'fixture'));
  expect(context('coordinator')).toHaveProperty('validation.stalled', expect.stringContaining('board hint'));
  expect(context('supervisor')).toHaveProperty('supervision.stalled', expect.stringContaining('supervision tick'));
  expect(context('supervisor')).toHaveProperty('supervision.stalled', expect.stringContaining('override with task-triage'));
  expect(roleCommands(config, 'implementer').some(c => c.command === 'i247 task-triage')).toBe(false);
  for (const role of ['coordinator', 'supervisor']) expect(roleCommands(config, role).some(c => c.command === 'i247 task-triage')).toBe(true);
});
