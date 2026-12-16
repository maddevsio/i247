import { expect, it } from 'vitest';
import { configuration } from '../fixtures/fixture.js';
import { deliveryWorkflowFixture } from '../fixtures/config-fixture.js';
import { startupContext, readStartupBriefing } from '../../src/bootstrap/bootstrap.js';
import { runVerbCommand } from '../../src/cli/verb-cli.js';

it('renders the same configured destination for each caller and retains T3 launch fields', () => {
  const config = configuration();
  config.workflow = deliveryWorkflowFixture();
  config.supervisor = { threadId: 'registered-t3' };
  const t3 = readStartupBriefing(startupContext(config, 'coordinator', config.id, undefined, undefined, false,
    { backend: 't3', sessionId: 'caller' }));
  expect(t3.communication).toContain('t3_thread_send for registered-t3');
  expect(t3.launch[0]?.hostTool).toBe('delegate_task');

  const orca = readStartupBriefing(startupContext(config, 'coordinator', config.id, undefined, undefined, false,
    { backend: 'orca', sessionId: 'caller', send: true }));
  expect(orca.communication).toContain('in its registered T3 session');
  expect(orca.communication).not.toContain('registered-t3');
  expect(orca.launch[0]).not.toHaveProperty('hostTool');
  expect(orca.permissions).toEqual(t3.permissions);
});

it('uses neutral role guidance when no supervising actor is configured', () => {
  const config = configuration();
  const supervisor = config.roles.supervisor;
  supervisor.permissions = supervisor.permissions.filter(permission => permission !== 'supervision.read');
  const source = startupContext(config, 'coordinator', config.id, undefined, undefined, false,
    { backend: null, sessionId: null });
  expect(readStartupBriefing(source).communication).toContain('Contact the assigned supervising role using its registered session.');
});

it('requires an explicit trusted session before starting a task even with a propagated marker', () => {
  const old = process.env.T3CODE_THREAD_ID;
  process.env.T3CODE_THREAD_ID = 'caller';
  try {
    expect(() => runVerbCommand('task-start', { config: 'unused.yaml', project: 'example', role: 'implementer', issue: '8' },
      ['task-start'], () => {})).toThrow('Verb requires configured project, trusted role/session');
  } finally {
    if (old === undefined) delete process.env.T3CODE_THREAD_ID;
    else process.env.T3CODE_THREAD_ID = old;
  }
});
