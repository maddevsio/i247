import { expect, it, vi } from 'vitest';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { scheduleFixture, scheduleInstallation } from '../fixtures/schedule-fixture.js';

it('sends an unchanged owner digest immediately and keeps the unchanged scheduled pass quiet', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  const scheduling = config.scheduling!;
  scheduling.threads.owner = 'owner-thread';
  scheduling.schedules['owner-feed'] = { ...scheduling.schedules.quota, audience: ['owner'] };
  const send = vi.fn<(message: DigestMessage) => void>();
  const driver = { send };
  try {
    await runSchedules(config, config.id, false, { driver, now: () => 0 });
    send.mockClear();
    const immediate = await runSchedules(config, config.id, false, { driver, now: () => 1000, sendOwnerNow: true });
    expect(immediate.messages.map(message => [message.role, message.status])).toEqual([['owner', 'sent']]);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].message).toContain('load: value=2');

    send.mockClear();
    const next = await runSchedules(config, config.id, false, { driver, now: () => 11000 });
    expect(next.messages).toEqual([]);
    expect(send).not.toHaveBeenCalled();

    set(6);
    const changed = await runSchedules(config, config.id, false, { driver, now: () => 21000 });
    expect(changed.messages.map(message => message.role)).toEqual(['supervisor', 'coordinator', 'owner']);
  } finally { directory.remove(); }
});

it('requires an enabled interval owner declaration and respects the live lease, recovery hold and STOP', async () => {
  const { config, store } = scheduleInstallation();
  config.notifications = { channels: { owner: { driver: 'telegram', events: ['schedule-digest'], timezone: 'UTC',
    tokenEnv: 'UNUSED_TOKEN', chatIdEnv: 'UNUSED_CHAT' } } };
  config.scheduling = schedulingSchema.parse({ command: ['unused'], schedules: {
    'owner-digest': { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 60 },
      audience: ['owner'], contents: { kind: 'sensors', sensors: ['board'], condition: 'changed' } },
  } });
  const send = vi.fn();
  const sendNow = () => runSchedules(config, config.id, false, { driver: { send }, sendOwnerNow: true });
  const lease = schedulerOwnership(config, false, false);
  try { await expect(sendNow()).rejects.toThrow('already active'); }
  finally { lease(); }
  store.update((state, save) => {
    state!.recovery.hold = true;
    save(state!);
  });
  await expect(sendNow()).resolves.toMatchObject({ blocked: 'Initialization/recovery or maintenance pending', messages: [] });
  store.update((state, save) => {
    state!.recovery.hold = false;
    state!.stop = { active: true, source: 'Controlled owner STOP' };
    save(state!);
  });
  await expect(sendNow()).resolves.toMatchObject({ stopped: { active: true }, messages: [] });
  const digest = config.scheduling.schedules['owner-digest'];
  digest.enabled = false;
  await expect(sendNow()).rejects.toThrow('Immediate owner digest requires');
  digest.enabled = true;
  digest.audience.push('coordinator');
  await expect(sendNow()).rejects.toThrow('Immediate owner digest requires');
  digest.audience = ['coordinator'];
  await expect(sendNow()).rejects.toThrow('Immediate owner digest requires');
  digest.audience = ['owner'];
  digest.timing = { kind: 'once', at: '2026-11-18T20:00:00.000Z' };
  await expect(sendNow()).rejects.toThrow('Immediate owner digest requires');
  digest.timing = { kind: 'interval', intervalSeconds: 60 };
  config.scheduling.schedules['another-feed'] = { ...digest };
  await expect(sendNow()).rejects.toThrow('requires exactly one enabled i247 interval schedule');
  expect(send).not.toHaveBeenCalled();
});
