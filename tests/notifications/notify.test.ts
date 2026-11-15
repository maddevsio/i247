import * as files from 'node:fs';
import { notify } from '../../src/notifications/notify.js';
import { expect, it, vi, onTestFinished } from 'vitest';
import { notificationsSchema } from '../../src/notifications/notification-config.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { scheduleRunner, runSchedules } from '../../src/schedules/schedule-run.js';

function fixture() {
  const fixture = scheduleFixture('changed');
  onTestFinished(fixture.directory.remove);
  Object.assign(fixture.config.roles.supervisor, { human: 'ask' });
  fixture.config.projects.example.notifications = notificationsSchema.parse({ channels: {
    owner: { driver: 'telegram', chatIdEnv: 'FIXTURE_CHAT', tokenEnv: 'UNSET_CREDENTIAL_REFERENCE', events: ['message', 'schedule-digest', 'sensor-alert'] },
  } });
  return fixture;
}

it('saves explicit notification intent before fixture delivery and permits another explicit send after success', async () => {
  const { config, directory } = fixture();
  const driver = { send: vi.fn(() => {
    expect(files.readFileSync(directory.path + '/.state/notify.json', 'utf8')).toContain('"failed":true');
  }) };
  expect(await notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).toMatchObject({ status: 'sent' });
  expect(driver.send.mock.calls[0]).toEqual([{ role: 'owner', threadId: 'owner', message: 'SUPER Attention' }]);
  await notify(config, 'example', 'supervisor', 'session', 'Again', driver);
  expect(driver.send).toHaveBeenCalledTimes(2);
  driver.send.mockRejectedValueOnce(new Error('uncertain') as never);
  await expect(notify(config, 'example', 'supervisor', 'session', 'Failure', driver)).rejects.toThrow('uncertain');
  await expect(notify(config, 'example', 'supervisor', 'session', 'Retry', driver)).rejects.toThrow('Previous notification outcome unknown');
});

it('rejects unknown selectors and absent message channels before delivery', async () => {
  const { config } = fixture();
  await expect(notify(config, 'missing', 'supervisor', 's', 'text')).rejects.toThrow('Unknown project');
  await expect(notify(config, 'example', 'missing', 's', 'text')).rejects.toThrow('Unknown role');
  delete config.projects.example.notifications;
  await expect(notify(config, 'example', 'supervisor', 's', 'text')).rejects.toThrow('No owner channel');
  config.projects.example.notifications = notificationsSchema.parse({ channels: { alert: { driver: 'telegram', chatIdEnv: 'FIXTURE_CHAT', tokenEnv: 'REF', events: ['sensor-alert'] } } });
  await expect(notify(config, 'example', 'supervisor', 's', 'text')).rejects.toThrow('No owner channel');
});

it('refuses missing credentials for explicit and scheduled owner sends', async () => {
  const config = fixture().config;
  config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
  await expect(runSchedules(config, 'example')).rejects.toThrow('delivery failed; outcome unknown');
  await expect(notify(config, 'example', 'supervisor', 'separate', 'test')).rejects.toThrow('Missing notification credential');
});


it('refuses none and omitted contact rules before intent or delivery, and allows inform and ask', async () => {
  const { config, directory } = fixture();
  const driver = { send: vi.fn() };
  for (const contact of [undefined, 'none']) {
    Reflect.deleteProperty(config.roles.supervisor, 'human');
    if (contact) Object.assign(config.roles.supervisor, { human: contact });
    await expect(notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).rejects.toThrow('human: none');
    expect(files.existsSync(directory.path + '/.state/notify.json')).toBe(false);
    expect(driver.send).not.toHaveBeenCalled();
  }
  for (const human of ['inform', 'ask']) {
    Object.assign(config.roles.supervisor, { human });
    await expect(notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).resolves.toMatchObject({ status: 'sent' });
  }
  expect(driver.send).toHaveBeenCalledTimes(2);
});


it('can notify while the foreground scheduler owns its lifetime lock', async () => {
  const { config } = fixture();
  const runner = scheduleRunner(config, 'example');
  const driver = { send: vi.fn() };
  try {
    await expect(notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).resolves.toMatchObject({ status: 'sent' });
    expect(driver.send).toHaveBeenCalledOnce();
  } finally { runner.release(); }
});
