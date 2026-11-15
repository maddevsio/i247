import { readFileSync, existsSync } from 'node:fs';
import { notify } from '../../src/notifications/notify.js';
import { expect, it, vi } from 'vitest';
import { notifyCli } from '../../src/notifications/notify-cli.js';
import { cliInput } from '../../src/cli/cli-input.js';
import { notificationsSchema } from '../../src/notifications/notification-config.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { scheduleRunner, runSchedules } from '../../src/schedules/schedule-run.js';

function fixture() {
  const fixture = scheduleFixture('changed');
  Object.assign(fixture.config.roles.supervisor, { human: 'ask' });
  fixture.config.projects.example.notifications = notificationsSchema.parse({ channels: {
    owner: { driver: 'telegram', target: 'owner-chat', tokenEnv: 'UNSET_CREDENTIAL_REFERENCE', events: ['message', 'schedule-digest', 'sensor-alert'] },
  } });
  return fixture;
}

it('saves explicit notification intent before fixture delivery and permits another explicit send after success', async () => {
  const { config, directory } = fixture();
  const driver = { send: vi.fn(() => {
    expect(readFileSync(directory.path + '/.state/notify.json', 'utf8')).toContain('"failed":true');
  }) };
  try {
    expect(await notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).toMatchObject({ status: 'sent' });
    expect(driver.send.mock.calls[0]).toEqual([{ role: 'owner', threadId: 'owner', message: 'SUPER Attention' }]);
    await notify(config, 'example', 'supervisor', 'session', 'Again', driver);
    expect(driver.send).toHaveBeenCalledTimes(2);
    driver.send.mockRejectedValueOnce(new Error('uncertain') as never);
    await expect(notify(config, 'example', 'supervisor', 'session', 'Failure', driver)).rejects.toThrow('uncertain');
    await expect(notify(config, 'example', 'supervisor', 'session', 'Retry', driver)).rejects.toThrow('Previous notification outcome unknown');
  } finally { directory.remove(); }
});

it('rejects unknown selectors and absent message channels before delivery', async () => {
  const { config, directory } = fixture();
  try {
    await expect(notify(config, 'missing', 'supervisor', 's', 'text')).rejects.toThrow('Unknown project');
    await expect(notify(config, 'example', 'missing', 's', 'text')).rejects.toThrow('Unknown role');
    delete config.projects.example.notifications;
    await expect(notify(config, 'example', 'supervisor', 's', 'text')).rejects.toThrow('No owner channel');
    config.projects.example.notifications = notificationsSchema.parse({ channels: { alert: { driver: 'telegram', target: 'chat', tokenEnv: 'REF', events: ['sensor-alert'] } } });
    await expect(notify(config, 'example', 'supervisor', 's', 'text')).rejects.toThrow('No owner channel');
  } finally { directory.remove(); }
});

it('routes schedule owner delivery and explicit CLI delivery to the default driver without network when credentials are absent', async () => {
  const { config, directory } = fixture();
  const write = vi.fn();
  try {
    await expect(notifyCli(cliInput(['notify'], write))).rejects.toThrow('notify requires');
    await expect(notifyCli(cliInput(['notify', '--config', 'fixture', '--project', 'example', '--role', 'supervisor', '--session', 's', '--to', 'other', '--text', 'test'], write))).rejects.toThrow('notify supports');
    // Invoke the default driver through the owner schedule with a controlled missing environment boundary.
    config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
    await expect(runSchedules(config, 'example')).rejects.toThrow('delivery failed; outcome unknown');
    await expect(notify(config, 'example', 'supervisor', 'separate', 'test')).rejects.toThrow('Missing notification credential');
  } finally { directory.remove(); }
});


it('refuses none and omitted contact rules before intent or delivery, and allows inform and ask', async () => {
  const { config, directory } = fixture();
  const driver = { send: vi.fn() };
  try {
    for (const contact of [undefined, 'none']) {
      Reflect.deleteProperty(config.roles.supervisor, 'human');
      if (contact) Object.assign(config.roles.supervisor, { human: contact });
      await expect(notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).rejects.toThrow('human: none');
      expect(existsSync(directory.path + '/.state/notify.json')).toBe(false);
      expect(driver.send).not.toHaveBeenCalled();
    }
    for (const human of ['inform', 'ask']) {
      Object.assign(config.roles.supervisor, { human });
      await expect(notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).resolves.toMatchObject({ status: 'sent' });
    }
    expect(driver.send).toHaveBeenCalledTimes(2);
  } finally { directory.remove(); }
});


it('can notify while the foreground scheduler owns its lifetime lock', async () => {
  const { config, directory } = fixture();
  const runner = scheduleRunner(config, 'example');
  const driver = { send: vi.fn() };
  try {
    await expect(notify(config, 'example', 'supervisor', 'session', 'Attention', driver)).resolves.toMatchObject({ status: 'sent' });
    expect(driver.send).toHaveBeenCalledOnce();
  } finally { runner.release(); directory.remove(); }
});
