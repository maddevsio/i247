import { expect, it, vi } from 'vitest';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { notificationDriver } from '../../src/notifications/notification-driver.js';
import { notificationsSchema } from '../../src/notifications/notification-config.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';

const message = { role: 'owner', threadId: 'owner', message: '[i247 scheduler] example quota' };

it('posts plain text at a controlled HTTP boundary using only an environment credential reference', async () => {
  // The credential is supplied by the process boundary; no credential value belongs in a fixture.
  const environment = vi.spyOn(process, 'env', 'get').mockReturnValue(new Proxy({}, { get: (_target, name) => String(name) }));
  const http = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
  try {
    await telegramDriver({ tokenEnv: 'CREDENTIAL_REFERENCE', chatIdEnv: 'FIXTURE_CHAT' }, http).send(message);
    expect(http).toHaveBeenCalledWith(expect.stringContaining('/sendMessage'), expect.objectContaining({
      method: 'POST', body: JSON.stringify({ chat_id: 'FIXTURE_CHAT', text: message.message, parse_mode: 'HTML' }),
    }));
    expect(http.mock.calls[0][0]).toContain(process.env.CREDENTIAL_REFERENCE);
  } finally { environment.mockRestore(); }
});

it('refuses missing credentials and sanitizes HTTP, API, JSON and transport failures without retries', async () => {
  const environment = vi.spyOn(process, 'env', 'get').mockReturnValue({});
  const http = vi.fn<typeof fetch>();
  try {
    await expect(telegramDriver({ tokenEnv: 'MISSING', chatIdEnv: 'FIXTURE_CHAT' }, http).send(message)).rejects.toThrow('Missing notification credential');
    expect(http).not.toHaveBeenCalled();
    environment.mockReturnValue({ REFERENCE: 'REFERENCE' });
    await expect(telegramDriver({ tokenEnv: 'REFERENCE', chatIdEnv: 'MISSING_CHAT' }, http).send(message)).rejects.toThrow('Missing notification chat ID environment variable: MISSING_CHAT');
    expect(http).not.toHaveBeenCalled();
    environment.mockReturnValue(new Proxy({}, { get: (_target, name) => String(name) }));
    for (const response of [new Response('{}', { status: 400 }), new Response('{"ok":false}'), new Response('invalid')]) {
      http.mockResolvedValueOnce(response);
      await expect(telegramDriver({ tokenEnv: 'REFERENCE', chatIdEnv: 'FIXTURE_CHAT' }, http).send(message)).rejects.toThrow('Telegram delivery failed; outcome unknown');
    }
    http.mockRejectedValueOnce(new Error('sensitive transport contents'));
    await expect(telegramDriver({ tokenEnv: 'REFERENCE', chatIdEnv: 'FIXTURE_CHAT' }, http).send(message)).rejects.toThrow('Telegram delivery failed; outcome unknown');
    expect(http).toHaveBeenCalledTimes(4);
  } finally { environment.mockRestore(); }
});

it('routes owner digests and act-now alerts to selected fixture channels once per pass', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  const send = vi.fn();
  config.projects.example.notifications = notificationsSchema.parse({ channels: {
    digest: { driver: 'telegram', chatIdEnv: 'DIGEST_CHAT', tokenEnv: 'DIGEST_REF', events: ['schedule-digest'] },
    alert: { driver: 'telegram', chatIdEnv: 'ALERT_CHAT', tokenEnv: 'ALERT_REF', events: ['sensor-alert', 'schedule-digest'] },
    manual: { driver: 'telegram', chatIdEnv: 'MANUAL_CHAT', tokenEnv: 'MANUAL_REF', events: ['message'] },
  } });
  config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
  const factory = vi.fn(channel => ({ send: (row: typeof message) => { send(channel.chatIdEnv, row); } }));
  try {
    await runSchedules(config, 'example', false, { now: () => 0, driver: notificationDriver(config, 'example', ['schedule-digest'], factory) });
    expect(send.mock.calls.map(([target]) => target)).toEqual(['DIGEST_CHAT', 'ALERT_CHAT']);
    set(5);
    await runSchedules(config, 'example', false, { now: () => 10000, driver: notificationDriver(config, 'example', ['schedule-digest', 'sensor-alert'], factory) });
    expect(send.mock.calls[2][1].message).toContain('act-now=yes');
    expect(send).toHaveBeenCalledTimes(4);
    await notificationDriver(config, 'example', ['message'], factory).send(message);
    expect(send.mock.calls.at(-1)![0]).toBe('MANUAL_CHAT');
    delete config.projects.example.notifications;
    await notificationDriver(config, 'example', ['message'], factory).send(message);
    expect(send).toHaveBeenCalledTimes(5);
  } finally { directory.remove(); }
});

it('uses the project language when no human reply language is configured', async () => {
  const { config, directory } = scheduleFixture('changed');
  const http = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubGlobal('fetch', http);
  vi.stubEnv('BOT_REF', 'fixture'); vi.stubEnv('CHAT_REF', 'fixture');
  config.projects.example.notifications = notificationsSchema.parse({ channels: {
    fixture: { driver: 'telegram', tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', format: 'human', events: ['schedule-digest'] },
  } });
  config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
  delete config.roles.supervisor;
  try {
    await runSchedules(config, 'example', false, { now: () => 0 });
    expect(JSON.parse(http.mock.calls[0][1]!.body as string).text).toContain('<b>Digest · example</b>');
  } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); directory.remove(); }
});
