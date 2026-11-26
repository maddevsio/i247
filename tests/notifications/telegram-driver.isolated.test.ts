import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { notificationDriver } from '../../src/notifications/notification-driver.js';
import { notificationsSchema } from '../../src/config/notification-config.js';
import { configuration } from '../fixtures/config-fixture.js';
import { readTelegramBody } from '../fixtures/notifications/telegram-request.js';

vi.mock('node:os', { spy: true });
const message = { role: 'owner', threadId: 'owner', message: 'Fixture alert' };

it('reads both private values at send time from temporary files, trims them and redacts transport errors', async () => {
  const directory = temporaryDirectory('telegram-reference-');
  const tokenFile = directory.path + '/credential';
  const chatIdFile = directory.path + '/chat';
  const credential = randomUUID();
  const chat = randomUUID();
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{"ok":true}'));
  const driver = telegramDriver({ tokenFile, chatIdFile }, http);
  // Generated fixture contents only; neither operational file is accessed.
  writeFileSync(tokenFile, `  ${credential}\n`, { mode: 0o600 });
  writeFileSync(chatIdFile, `  ${chat}\n`, { mode: 0o600 });
  try {
    await driver.send(message);
    expect(http.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${credential}/sendMessage`);
    expect(readTelegramBody(http.mock.calls[0][1])).toEqual({ chat_id: chat, text: message.message, parse_mode: 'HTML' });
    http.mockRejectedValueOnce(new Error(`transport includes ${credential} and ${chat}`));
    await expect(driver.send(message)).rejects.toThrow(/^Telegram delivery failed; outcome unknown \(no automatic retry\); stage=network; status=unknown; payloadLength=13$/);
  } finally { directory.remove(); }
});

it('expands both ~/ references through homedir and the configured channel driver', async () => {
  const directory = temporaryDirectory('telegram-home-');
  const home = vi.spyOn(os, 'homedir').mockReturnValue(directory.path);
  const http = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', http);
  const config = configuration();
  config.notifications = notificationsSchema.parse({ channels: {
    fixture: { driver: 'telegram', tokenFile: '~/credential', chatIdFile: '~/chat', events: ['message'] },
  } });
  writeFileSync(directory.path + '/credential', randomUUID(), { mode: 0o600 });
  const chat = randomUUID();
  writeFileSync(directory.path + '/chat', chat, { mode: 0o600 });
  try {
    await notificationDriver(config, ['message']).send(message);
    expect(home).toHaveBeenCalledTimes(2);
    expect(readTelegramBody(http.mock.calls[0][1])).toHaveProperty('chat_id', chat);
  } finally { vi.unstubAllGlobals(); home.mockRestore(); directory.remove(); }
});

it('refuses missing, unreadable and empty fixture files without HTTP calls or raw filesystem errors', async () => {
  const directory = temporaryDirectory('telegram-read-failure-');
  const http = vi.fn<typeof fetch>();
  const empty = directory.path + '/empty';
  const valid = directory.path + '/valid';
  writeFileSync(empty, ' \n', { mode: 0o600 });
  writeFileSync(valid, randomUUID(), { mode: 0o600 });
  try {
    for (const path of [directory.path + '/missing', directory.path, empty]) {
      await expect(telegramDriver({ tokenFile: path, chatIdFile: valid }, http).send(message)).rejects.toThrow(/stage=credential-reference; status=unknown; payloadLength=unknown$/);
      await expect(telegramDriver({ tokenFile: valid, chatIdFile: path }, http).send(message)).rejects.toThrow(/stage=chat-reference; status=unknown; payloadLength=unknown$/);
    }
    expect(http).not.toHaveBeenCalled();
  } finally { directory.remove(); }
});

it('requires exactly one reference each for credential and chat ID, with no inline target', () => {
  const channel = { driver: 'telegram', events: ['message'] };
  const parse = (references: object) => notificationsSchema.safeParse({ channels: { fixture: { ...channel, ...references } } }).success;
  for (const token of [{ tokenEnv: 'REFERENCE' }, { tokenFile: '/fixture/token' }]) {
    for (const chat of [{ chatIdEnv: 'CHAT_REFERENCE' }, { chatIdFile: '/fixture/chat' }]) expect(parse({ ...token, ...chat })).toBe(true);
    for (const chat of [{}, { chatIdFile: '' }, { chatIdEnv: 'CHAT_REFERENCE', chatIdFile: '/fixture/chat' }, { target: 'fixture-inline-target' }]) expect(parse({ ...token, ...chat })).toBe(false);
  }
  for (const token of [{}, { tokenFile: '' }, { tokenEnv: 'REFERENCE', tokenFile: '/fixture/token' }]) expect(parse({ ...token, chatIdEnv: 'CHAT_REFERENCE' })).toBe(false);
});

it('validates layout overrides and reset timezones', () => {
  const fixture = { driver: 'telegram', tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', events: ['schedule-digest'] };
  for (const format of ['human', 'compact']) {
    expect(notificationsSchema.safeParse({ channels: { fixture: { ...fixture, format, timezone: 'Europe/Moscow' } } }).success).toBe(true);
  }
  for (const fields of [{ format: 'raw' }, { timezone: 'invalid/timezone' }]) {
    expect(notificationsSchema.safeParse({ channels: { fixture: { ...fixture, ...fields } } }).success).toBe(false);
  }
});

it('reads canonical references from the selected .env and prefers injected process values', async () => {
  const directory = temporaryDirectory('telegram-dotenv-');
  const path = directory.path + '/i247.yaml';
  const envFile = directory.path + '/.env';
  const token = { env: 'I247_TEST_CANONICAL_BOT' };
  const chatId = { env: 'I247_TEST_CANONICAL_CHAT' };
  try {
    vi.stubEnv(token.env, undefined);
    vi.stubEnv(chatId.env, 'injected-chat');
    writeFileSync(envFile, 'I247_TEST_CANONICAL_BOT="local-bot"\nI247_TEST_CANONICAL_CHAT=local-chat\n', { mode: 0o600 });
    const { channels } = notificationsSchema.parse({ channels: {
      fixture: { driver: 'telegram', events: ['message'], token, chatId },
    } });
    const http = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    const driver = telegramDriver(channels.fixture, http, 'en', undefined, path);
    await driver.send(message);
    expect(String(http.mock.calls[0][0])).toContain('/botlocal-bot/sendMessage');
    expect(String(http.mock.calls[0][1]?.body)).toContain('"chat_id":"injected-chat"');
    vi.stubEnv(chatId.env, undefined);
    await driver.send(message);
    expect(String(http.mock.calls[1][1]?.body)).toContain('"chat_id":"local-chat"');
    for (const optionalChat of ['', 'I247_TEST_CANONICAL_CHAT=\n']) {
      writeFileSync(envFile, 'I247_TEST_CANONICAL_BOT=local-bot\n' + optionalChat);
      await expect(driver.send(message)).rejects.toThrow('stage=chat-reference');
    }
    unlinkSync(envFile);
    mkdirSync(envFile);
    await expect(driver.send(message)).rejects.toThrow('stage=credential-reference');
    expect(http).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllEnvs(); directory.remove(); }
});
