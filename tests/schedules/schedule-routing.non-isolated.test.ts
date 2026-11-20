import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { notificationsSchema } from '../../src/config/notification-config.js';
import { readTelegramBody } from '../fixtures/notifications/telegram-request.js';

const recordedArgumentsSchema = z.array(z.string());

function ownerScheduleFixture(condition = 'changed') {
  const fixture = scheduleFixture(condition);
  fixture.config.notifications = notificationsSchema.parse({ channels: {
    telegram: { driver: 'telegram', timezone: 'UTC', chatIdEnv: 'FIXTURE_CHAT', tokenEnv: 'OPERATIONAL_REFERENCE', events: ['schedule-digest', 'sensor-alert'] },
  } });
  fixture.config.scheduling!.schedules.quota.audience = ['owner'];
  return fixture;
}

it('delivers owner changed digests and rising alerts through the default channel driver at a controlled HTTP boundary', async () => {
  const { config, directory, set } = ownerScheduleFixture();
  config.sensors!.load.audience = ['owner'];
  const environment = vi.spyOn(process, 'env', 'get').mockReturnValue(new Proxy({}, { get: (_target, name) => String(name) }));
  const http = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubGlobal('fetch', http);
  try {
    await runSchedules(config, 'example', false, { now: () => 0 });
    set(5);
    await runSchedules(config, 'example', false, { now: () => 10000 });
    expect(http).toHaveBeenCalledTimes(2);
    const bodies = http.mock.calls.map(([, init]) => readTelegramBody(init));
    expect(bodies[0]).toMatchObject({ chat_id: 'FIXTURE_CHAT', text: '<b>Сводка · example · UTC</b>\n\nload: value=2' });
    expect(bodies[1].text).toContain('load: value=5');
    expect(bodies[1].text).not.toContain('⚠️ Требуется действие');
    set(9);
    config.sensors!.load.audience = ['coordinator'];
    expect((await runSchedules(config, 'example', false, { now: () => 20000 })).messages).toEqual([]);
  } finally { vi.unstubAllGlobals(); environment.mockRestore(); directory.remove(); }
});

it('refuses an owner audience without a thread or configured messenger channel', async () => {
  const { config, directory } = scheduleFixture();
  config.scheduling!.schedules.quota.audience = ['owner'];
  try {
    await expect(runSchedules(config, 'example')).rejects.toThrow('no thread for owner');
    config.notifications = { channels: {} };
    await expect(runSchedules(config, 'example')).rejects.toThrow('no thread for owner');
  } finally { directory.remove(); }
});

it('keeps an existing owner T3 destination when messenger channels are absent', async () => {
  const { config, directory, set } = scheduleFixture();
  const { readFileSync } = await import('node:fs');
  const path = directory.path + '/delivery.json';
  const scheduling = config.scheduling!;
  scheduling.threads.owner = 'owner-thread';
  scheduling.schedules.quota.audience = ['owner'];
  scheduling.command = [process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))', path];
  set(5);
  try {
    await runSchedules(config, 'example');
    expect(recordedArgumentsSchema.parse(JSON.parse(readFileSync(path, 'utf8'))).slice(0, 3)).toEqual(['thread', 'send', 'owner-thread']);
  } finally { directory.remove(); }
});

it.each(['threshold', 'changed'])('retries an asynchronous owner-channel failure at the next %s interval', async condition => {
  const { config, directory, set } = ownerScheduleFixture(condition);
  const { readFileSync } = await import('node:fs');
  set(5);
  const environment = vi.spyOn(process, 'env', 'get').mockReturnValue(new Proxy({}, { get: (_target, name) => String(name) }));
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('private response', { status: 500 }))
    .mockResolvedValueOnce(new Response('{"ok":true}'));
  vi.stubGlobal('fetch', http);
  const pass = (time: number) => runSchedules(config, 'example', false, { now: () => time });
  try {
    const error = await pass(0).catch((failure: unknown) => failure);
    if (!(error instanceof Error)) throw new Error('Expected the owner channel to reject');
    expect(error.message).toContain('digest will retry at the next due interval; Telegram delivery failed; outcome unknown');
    expect(error.message).toContain('stage=http; status=500; payloadLength=');
    expect(error.message).not.toContain('private response');
    expect(readFileSync(directory.path + '/.state/schedule.json', 'utf8')).toContain('"failed":true');
    expect((await pass(9999)).messages).toEqual([]);
    expect(http).toHaveBeenCalledTimes(1);
    expect((await pass(10000)).messages).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('retrying digest after uncertain delivery; duplicates possible'));
    expect(readFileSync(directory.path + '/.state/schedule.json', 'utf8')).toContain('"failed":false');
    expect((await pass(20000)).messages).toEqual([]);
    expect(http).toHaveBeenCalledTimes(2);
  } finally { vi.unstubAllGlobals(); log.mockRestore(); environment.mockRestore(); directory.remove(); }
});
