import { expect, it, vi } from 'vitest';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { notificationDriver } from '../../src/notifications/notification-driver.js';
import { notificationsSchema } from '../../src/config/notification-config.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { readFileSync } from 'node:fs';

const secret = 'private-token-chat-body-URL-response';
const message = { role: 'owner', threadId: 'owner', message: secret };
const channel = { tokenEnv: 'TOKEN_REF', chatIdEnv: 'CHAT_REF', format: 'compact' as const };

it.each([
  ['http', () => new Response(secret, { status: 429 }), 429],
  ['response', () => new Response(JSON.stringify({ ok: false, description: secret })), 200],
  ['response', () => new Response(secret), 200],
  ['response', () => new Response('null'), 200],
  ['network', () => { throw new Error(secret); }, 'unknown'],
] as const)('retains only safe %s metadata from the actual driver', async (stage, response, status) => {
  vi.stubEnv('TOKEN_REF', secret); vi.stubEnv('CHAT_REF', secret);
  const http = vi.fn<typeof fetch>().mockImplementation(async () => response());
  try {
    const error = await Promise.resolve(telegramDriver(channel, http).send(message)).catch(error => error);
    expect(error.message).toContain(`stage=${stage}; status=${status}; payloadLength=${secret.length}`);
    expect(error.message).not.toContain(secret);
    expect(http).toHaveBeenCalledTimes(1);
  } finally { vi.unstubAllEnvs(); }
});

it('identifies rendering before transport without leaking the renderer error or private references', async () => {
  vi.stubEnv('TOKEN_REF', secret); vi.stubEnv('CHAT_REF', secret);
  const http = vi.fn<typeof fetch>();
  const malformed = { ...message, get message(): string { throw new Error(secret); } };
  try {
    const error = await Promise.resolve(telegramDriver(channel, http).send(malformed)).catch(error => error);
    expect(error.message).toBe('Telegram delivery failed; outcome unknown (no automatic retry); stage=render; status=unknown; payloadLength=unknown');
    expect(http).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});

it('keeps safe transport diagnostics through notification routing and scheduler with the existing due retry', async () => {
  const { config, directory, set } = scheduleFixture();
  config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
  config.projects.example.notifications = notificationsSchema.parse({ channels: {
    fixture: { driver: 'telegram', ...channel, events: ['schedule-digest'] },
  } });
  vi.stubEnv('TOKEN_REF', secret); vi.stubEnv('CHAT_REF', secret);
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(secret, { status: 400 }))
    .mockResolvedValueOnce(new Response('{"ok":true}'));
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const driver = notificationDriver(config, 'example', ['schedule-digest'], value => telegramDriver(value, http));
  const pass = (now: number) => runSchedules(config, 'example', false, { now: () => now, driver });
  set(5);
  try {
    const error = await pass(0).catch(error => error);
    const text = JSON.parse(http.mock.calls[0][1]!.body as string).text as string;
    expect(error.message).toBe('Schedule owner/owner: delivery failed; outcome unknown; digest will retry at the next due interval; '
      + `Telegram delivery failed; outcome unknown (no automatic retry); stage=http; status=400; payloadLength=${text.length}`);
    expect(error.message).not.toContain(secret);
    expect(readFileSync(directory.path + '/.state/schedule.json', 'utf8')).toContain('"failed":true');
    expect((await pass(9999)).messages).toEqual([]);
    expect(http).toHaveBeenCalledTimes(1);
    expect((await pass(10000)).messages).toHaveLength(1);
    expect(http).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(readFileSync(directory.path + '/.state/schedule.json', 'utf8')).toContain('"failed":false');
    expect((await pass(20000)).messages).toEqual([]);
  } finally { log.mockRestore(); vi.unstubAllEnvs(); directory.remove(); }
});
