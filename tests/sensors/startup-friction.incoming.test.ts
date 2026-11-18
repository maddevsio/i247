import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { afterEach, expect, it, vi } from 'vitest';
import { startupIncoming } from '../../src/sensors/startup-friction.js';

const execute = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFileSync: execute }));

afterEach(() => vi.resetAllMocks());

it('counts literal incoming keywords without claiming agent attribution or startup boundaries', () => {
  const messages = [
    { role: 'user', text: 'Please bind my assignment.' },
    { role: 'user', text: 'Assignment missing; launcher/runtime unavailable.' },
    { role: 'user', text: 'Can you assign me? dispatch CI after make check?' },
    { role: 'user', text: 'Unrelated message about capacity.' },
    { role: 'assistant', text: 'bind assign launcher runtime dispatch CI make check' },
  ];
  execute.mockReturnValue(JSON.stringify({ thread: { threadId: 'coordinator' }, messages }));
  const report = startupIncoming('/path/t3', 'coordinator');
  expect(execute).toHaveBeenCalledWith('/path/t3', ['thread', 'show', 'coordinator', '--json', '--messages', '100'], expect.objectContaining({ timeout: 30000 }));
  expect(report).toMatchObject({ source: 'coordinator', sampledMessages: 5, incomingMessages: 4,
    counts: { binding: 3, launcher: 1, ci: 1, checks: 1 }, maxGroupMessages: 3,
    agents: null, firstOutput: null, failedCommands: null, reason: expect.stringContaining('lack sender identity and timestamps') });
  expect(report.groups?.[0]).toEqual({ keyword: 'binding', messages: 3, texts: [messages[0].text, messages[1].text, messages[2].text] });
});

it('distinguishes observed zero from missing CLI, failed reads and malformed activity', () => {
  expect(startupIncoming()).toMatchObject({ source: null, maxGroupMessages: null });
  expect(startupIncoming('/path/t3')).toMatchObject({ counts: null, sourceReason: expect.stringContaining('Configure') });
  execute.mockReturnValue(JSON.stringify({ thread: { threadId: 'coordinator' }, messages: [] }));
  expect(startupIncoming('/path/t3', 'coordinator')).toMatchObject({ counts: { binding: 0, launcher: 0, ci: 0, checks: 0 }, maxGroupMessages: 0 });
  execute.mockReturnValue('{"thread":{"threadId":"other"},"messages":[]}');
  expect(startupIncoming('/path/t3', 'coordinator')).toMatchObject({ maxGroupMessages: null, sourceReason: expect.stringContaining('malformed') });
  execute.mockImplementation(() => { throw new Error('read unavailable'); });
  expect(startupIncoming('/path/t3', 'coordinator')).toMatchObject({ groups: null });
});

it('reads the scheduling coordinator for the built-in and follows thread changes', async () => {
  const { configuration } = await import('../fixtures/config-fixture.js');
  const { sense } = await import('../../src/sensors/sense.js');
  const config = configuration();
  config.workflow = readTrackedConfig('examples/factory.yaml').workflow;
  const { schedulingSchema } = await import('../../src/config/schedule-config.js');
  config.scheduling = schedulingSchema.parse({ command: ['/path/t3', 'prefix'], threads: { coordinator: 'first' }, schedules: {} });
  for (const thread of ['first', 'replacement']) {
    config.scheduling!.threads.coordinator = thread;
    execute.mockReturnValue(JSON.stringify({ thread: { threadId: thread }, messages: [] }));
    expect((await sense(config, 'example', 'startup-friction')).sensors[0].data).toMatchObject({ source: thread, maxGroupMessages: 0 });
    expect(execute).toHaveBeenLastCalledWith('/path/t3', ['prefix', 'thread', 'show', thread, '--json', '--messages', '100'], expect.anything());
  }
});
