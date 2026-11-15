import { expect, it, vi } from 'vitest';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { notificationsSchema } from '../../src/notifications/notification-config.js';

it('delivers owner changed digests and rising alerts through the default channel driver at a controlled HTTP boundary', async () => {
  const { config, directory, set } = scheduleFixture('changed');
  config.projects.example.notifications = notificationsSchema.parse({ channels: {
    telegram: { driver: 'telegram', chatIdEnv: 'FIXTURE_CHAT', tokenEnv: 'OPERATIONAL_REFERENCE', events: ['schedule-digest', 'sensor-alert'] },
  } });
  config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
  config.projects.example.sensors!.load.audience = ['owner'];
  const environment = vi.spyOn(process, 'env', 'get').mockReturnValue(new Proxy({}, { get: (_target, name) => String(name) }));
  const http = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubGlobal('fetch', http);
  try {
    await runSchedules(config, 'example', false, { now: () => 0 });
    set(5);
    await runSchedules(config, 'example', false, { now: () => 10000 });
    expect(http).toHaveBeenCalledTimes(2);
    const bodies = http.mock.calls.map(([, init]) => JSON.parse(init!.body as string));
    expect(bodies[0]).toMatchObject({ chat_id: 'FIXTURE_CHAT', text: expect.stringContaining('[i247 scheduler]') });
    expect(bodies[1].text).toContain('act-now=yes');
    set(9);
    config.projects.example.sensors!.load.audience = ['coordinator'];
    expect((await runSchedules(config, 'example', false, { now: () => 20000 })).messages).toEqual([]);
  } finally { vi.unstubAllGlobals(); environment.mockRestore(); directory.remove(); }
});

it('refuses an owner audience without a thread or configured messenger channel', async () => {
  const { config, directory } = scheduleFixture();
  config.projects.example.scheduling!.schedules.quota.audience = ['owner'];
  try {
    await expect(runSchedules(config, 'example')).rejects.toThrow('no thread for owner');
    config.projects.example.notifications = { channels: {} };
    await expect(runSchedules(config, 'example')).rejects.toThrow('no thread for owner');
  } finally { directory.remove(); }
});

it('keeps an existing owner T3 destination when messenger channels are absent', async () => {
  const { config, directory, set } = scheduleFixture();
  const { readFileSync } = await import('node:fs');
  const path = directory.path + '/delivery.json';
  const scheduling = config.projects.example.scheduling!;
  scheduling.threads.owner = 'owner-thread';
  scheduling.schedules.quota.audience = ['owner'];
  scheduling.command = [process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))', path];
  set(5);
  try {
    await runSchedules(config, 'example');
    expect(JSON.parse(readFileSync(path, 'utf8')).slice(0, 3)).toEqual(['thread', 'send', 'owner-thread']);
  } finally { directory.remove(); }
});
