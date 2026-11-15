import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { notificationDriver } from '../../src/notifications/notification-driver.js';
import { notificationsSchema } from '../../src/notifications/notification-config.js';
import { configuration } from '../fixtures/config-fixture.js';

vi.mock('node:os', { spy: true });

const message = { role: 'owner', threadId: 'owner', message: 'Fixture alert' };

it('reads a temporary credential file only at send time, trims it, and redacts transport errors', async () => {
  const directory = temporaryDirectory('telegram-reference-');
  const path = directory.path + '/credential';
  const credential = randomUUID();
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{"ok":true}'));
  const driver = telegramDriver('fixture-chat', { tokenFile: path }, http);
  // This generated fixture is never the operational credential file.
  writeFileSync(path, `  ${credential}\n`, { mode: 0o600 });
  try {
    await driver.send(message);
    expect(http.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${credential}/sendMessage`);
    http.mockRejectedValueOnce(new Error(`transport URL includes ${credential}`));
    await expect(driver.send(message)).rejects.toThrow(/^Telegram delivery failed; outcome unknown \(no automatic retry\)$/);
  } finally { directory.remove(); }
});

it('expands ~/ through homedir and routes file references through the configured channel driver', async () => {
  const directory = temporaryDirectory('telegram-home-');
  const home = vi.spyOn(os, 'homedir').mockReturnValue(directory.path);
  const http = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', http);
  const credential = randomUUID();
  const config = configuration();
  config.projects.example.notifications = notificationsSchema.parse({ channels: {
    fixture: { driver: 'telegram', target: 'fixture-chat', tokenFile: '~/credential', events: ['message'] },
  } });
  writeFileSync(directory.path + '/credential', credential, { mode: 0o600 });
  try {
    await notificationDriver(config, 'example', ['message']).send(message);
    expect(home).toHaveBeenCalledOnce();
    expect(http.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${credential}/sendMessage`);
  } finally { vi.unstubAllGlobals(); home.mockRestore(); directory.remove(); }
});

it('refuses missing, unreadable and empty fixture files without HTTP calls or raw filesystem errors', async () => {
  const directory = temporaryDirectory('telegram-read-failure-');
  const http = vi.fn<typeof fetch>();
  const empty = directory.path + '/empty';
  writeFileSync(empty, ' \n', { mode: 0o600 });
  try {
    for (const tokenFile of [directory.path + '/missing', directory.path, empty]) {
      await expect(telegramDriver('fixture-chat', { tokenFile }, http).send(message)).rejects.toThrow(/^Cannot read notification credential file \(missing, unreadable or empty\)$/);
    }
    expect(http).not.toHaveBeenCalled();
  } finally { directory.remove(); }
});

it('requires exactly one credential reference per channel', () => {
  const channel = { driver: 'telegram', target: 'fixture-chat', events: ['message'] };
  for (const reference of [{}, { tokenFile: '' }, { tokenEnv: 'REFERENCE', tokenFile: '/fixture/path' }]) {
    expect(notificationsSchema.safeParse({ channels: { fixture: { ...channel, ...reference } } }).success).toBe(false);
  }
});
