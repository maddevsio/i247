import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { t3CliDriver } from '../../src/schedules/schedule-driver.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

vi.mock('node:child_process', { spy: true });

it('renders the same digest as compact T3 text and escaped Russian Telegram HTML at controlled boundaries', async () => {
  const message = digestFixture();
  const execute = vi.spyOn(processes, 'execFileSync').mockReturnValue('');
  const http = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubEnv('BOT_REF', 'fixture'); vi.stubEnv('CHAT_REF', 'fixture');
  try {
    t3CliDriver(['/fixture/t3']).send(message);
    expect(execute.mock.calls[0][1]).toEqual(['thread', 'send', 'owner', '[scheduler] i247<&> · quotas\ncapacity:\ncodex available 5h 45% left open reset 2026-11-20T15:45Z\n\nGitHub REST 4000/5000; GitHub GraphQL 10/5000\nact-now=no\n']);
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', timezone: 'Europe/Moscow' }, http, 'ru').send(message);
    expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual({ chat_id: 'fixture', parse_mode: 'HTML',
      text: '<b>Сводка · i247&lt;&amp;&gt;</b>\nКвоты:\n🟢 codex: 300 мин: 45% осталось (сброс: 20.11, 18:45 GMT+3)\n\nGitHub:\n🟡 GitHub GraphQL: 10/5000 (сброс: 20.11, 18:45 GMT+3)' });
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', format: 'compact' }, http).send(message);
    expect(JSON.parse(http.mock.calls[1][1]!.body as string)).toEqual({ chat_id: 'fixture', text: message.message });
  } finally { vi.unstubAllEnvs(); execute.mockRestore(); }
});

it('shows low, exhausted, unknown and multiple quota windows without inventing observations', () => {
  const message = digestFixture();
  const sensor = message.digest!.sensors[0];
  const data = sensor.data as CapacitySnapshot;
  const quota = data.products[0].quota;
  const window = quota.pools[0].windows[0];
  data.github = null; data.githubGraphql = null;
  window.remaining_percent = 10; window.resets_at = null; window.window_minutes = null;
  sensor.actNow = true;
  expect(humanDigest(message, 'en', 'UTC')).toBe('<b>Digest · i247&lt;&amp;&gt;</b>\nQuotas:\n🟡 codex: 10% left (reset: unknown)\n\n⚠️ Action needed');
  window.state = 'exhausted';
  expect(humanDigest(message, 'ru')).toContain('🔴 codex');
  window.state = 'open'; window.remaining_percent = 0;
  expect(humanDigest(message, 'en')).toContain('🔴 codex');
  window.remaining_percent = null;
  expect(humanDigest(message, 'en')).toContain('⚪ codex: unknown (reset: unknown)');
  window.remaining_percent = 50; quota.status = 'unknown';
  expect(humanDigest(message, 'en')).toContain('⚪ codex');
  quota.status = 'available'; quota.ordinary_usage_allowed = false;
  expect(humanDigest(message, 'en')).toContain('🔴 codex');
  quota.ordinary_usage_allowed = null;
  quota.pools[0].windows.push({ ...window });
  expect(humanDigest(message, 'en')).toContain(' / 50% left');
  quota.pools = [];
  expect(humanDigest(message, 'en')).toContain('⚪ codex: unknown');
});

it('escapes free text and non-capacity sensors, showing action only when requested', () => {
  expect(humanDigest({ role: 'owner', threadId: 'owner', message: '<b>a & b</b>' }, 'en')).toBe('&lt;b&gt;a &amp; b&lt;/b&gt;');
  const message = digestFixture();
  const driver = telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF' });
  expect(driver.format!(message)).toContain('<b>Digest');
  message.digest!.sensors[0].id = 'custom<&>';
  message.digest!.sensors[0].status = 'unavailable';
  expect(humanDigest(message, 'en')).toBe('<b>Digest · i247&lt;&amp;&gt;</b>\ncustom&lt;&amp;&gt;: unavailable');
  message.digest!.sensors[0].actNow = true;
  expect(humanDigest(message, 'ru')).toContain('⚠️ Требуется действие');
});

it('delivers three sensor sections in one human message and one compact T3 message', async () => {
  const message = digestFixture();
  const template = message.digest!.sensors[0];
  message.digest!.sensors.push(
    { ...template, id: 'host-load', data: { load5: 2, cpus: 4 } as never },
    { ...template, id: 'board', data: { tasks: 7, actionable: 3, openPrs: 2, stages: { implementation: 4, ci: 1, review: 1, delivery: 1 }, ready: 2, waiting: 1, backlog: 0 } as never },
  );
  const { compactDigest } = await import('../../src/notifications/compact-digest.js');
  message.message = compactDigest(message.digest!);
  const execute = vi.spyOn(processes, 'execFileSync').mockReturnValue('');
  const http = vi.fn<typeof fetch>().mockResolvedValue(new Response('{"ok":true}'));
  vi.stubEnv('BOT_REF', 'fixture'); vi.stubEnv('CHAT_REF', 'fixture');
  try {
    t3CliDriver(['/fixture/t3']).send(message);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(message.message).toContain('\n\nhost load 2.0 / 4 CPU\n\nboard: open tasks=7');
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF' }, http, 'ru').send(message);
    expect(http).toHaveBeenCalledTimes(1);
    const text = JSON.parse(http.mock.calls[0][1]!.body as string).text;
    expect(text).toContain('Квоты:');
    expect(text).toContain('\n\nНагрузка хоста:\nhost load 2.0 / 4 CPU');
    expect(text).toContain('\n\nЗадачи:\nОткрытые задачи=7; разработка=4 CI=1 ревью=1 поставка=1');
    expect(humanDigest(message, 'en')).toContain('\n\nBoard:\nopen tasks=7');
    expect(humanDigest(message, 'en')).toContain('\n\nHost load:\n');
  } finally { vi.unstubAllEnvs(); execute.mockRestore(); }
});

it('preserves unavailable board and host observations instead of reporting zero', () => {
  const message = digestFixture();
  const sensor = message.digest!.sensors[0];
  sensor.data = null as never;
  for (const id of ['board', 'host-load']) {
    sensor.id = id;
    sensor.status = 'pending/slow';
    expect(humanDigest(message, 'en')).toContain(`${id}: pending/slow`);
  }
});
