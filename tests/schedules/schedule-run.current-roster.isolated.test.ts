import { mockMetadata } from '../fixtures/runtime/thread-metadata.js';
import { execFile } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { registerBinding, sessionBindingKey } from '../../src/config/state/bindings.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { mockSharedSensorWorker, scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { boardDigestData } from '../fixtures/digest-fixture.js';

vi.mock('node:child_process', { spy: true });

it('keeps quotas independent and shares one board-backed roster between the role and owner digests', async () => {
  mockSharedSensorWorker();
  const { config } = scheduleInstallation();
  config.roles.coordinator.language = 'ru';
  const settings = { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 1 } };
  config.scheduling = schedulingSchema.parse({ command: ['/controlled/t3'], threads: { owner: 'owner-thread' }, alias: 'test',
    schedules: {
      quotas: { ...settings, audience: ['coordinator'], contents: { kind: 'sensors', sensors: ['thread-observation'], condition: 'changed' } },
      role: { ...settings, audience: ['coordinator'], contents: { kind: 'sensors', sensors: ['thread-observation', 'board'], condition: 'changed' } },
      'owner-digest': { ...settings, audience: ['owner'], contents: { kind: 'sensors', sensors: ['thread-observation', 'board'], condition: 'changed' } },
    },
  });
  config.sensors = { 'thread-observation': sensorConfigSchema.parse({
    audience: ['coordinator', 'owner'], threadObservation: { workerRoles: ['implementer'], freshnessMs: 1000 },
  }) };
  registerBinding(config, 'coordinator', 'parent', 'host receipt');
  registerBinding(config, sessionBindingKey('implementer', 'current', '793'), 'current', 'delegate receipt',
    { kind: 'delegate', role: 'implementer', task: '793', parentRole: 'coordinator', parentThreadId: 'parent' });
  const board = vi.spyOn(builtinSensors.board, 'read').mockReturnValue({
    ...boardDigestData(),
    snapshot: { tasks: [{ issue: 793, stage: 'implementation', facts: { execution: null },
      assignment: { role: 'implementer', sessionId: 'current', active: true } }] },
  } as unknown as ReturnType<typeof builtinSensors.board.read>);
  const lookup = mockMetadata(execFile, (_command, args) => JSON.stringify({
    thread: { threadId: args![2], activeRunId: 'active', status: 'running', pendingRequestCount: 0,
      blockedOnThreadWait: false, pendingBackgroundTasks: [] },
  }));
  const messages: DigestMessage[] = [];
  const driver = { send: (message: DigestMessage) => { messages.push(message); } };
  try {
    await runSchedules(config, config.id, false, { driver, now: () => 0 });
    expect(board).toHaveBeenCalledOnce();
    expect(lookup.mock.calls.filter(([, args]) => Array.isArray(args) && args[2] === 'current')).toHaveLength(1);
    expect(messages[0].message).not.toContain('implementer #793');
    expect(messages[1].message).toContain('implementer #793 · работает · очередь не измерена');
    expect(messages[2].activeWorkers).toBe(1);
    expect(humanDigest(messages[2], 'en', 'UTC')).toContain('<b>Workers</b>\nActive: 1');
    expect((await runSchedules(config, config.id, false, { driver, now: () => 1000 })).messages).toEqual([]);
    expect(board).toHaveBeenCalledTimes(2);
  } finally { board.mockRestore(); lookup.mockRestore(); }
});
