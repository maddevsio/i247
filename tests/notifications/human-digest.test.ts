import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { t3CliDriver } from '../../src/schedules/schedule-driver.js';
import { digestFixture, boardDigestData } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { ThrottleStatus } from '../../src/config/throttle-schema.js';

vi.mock('node:child_process', { spy: true });

function creditPolicy(): ThrottleStatus {
  return { mode: 'normal', maxImplementers: null, unknown: [], reasons: [{
    key: 'codex/10080/empty', bucket: 'codex/10080', rule: 'empty', strategy: 'stop',
    selectedRemedy: 'credits', skippedRemedies: [], bankedResets: 3, cap: null, remaining: 0, below: 1,
    reset: '2026-11-20T15:45:00Z', observedAt: '2026-11-20T15:00:00Z', freshness: 'fresh',
    visibilityOnly: true, binding: null,
  }] };
}

function capacityDigest() {
  const message = digestFixture();
  const sensor = message.digest!.sensors[0];
  const data = sensor.data as CapacitySnapshot & { throttling?: Record<string, ThrottleStatus> };
  const quota = data.products[0].quota;
  const window = quota.pools[0].windows[0];
  data.github = null; data.githubGraphql = null;
  return { message, sensor, data, quota, window };
}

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
  const { message, sensor, quota, window } = capacityDigest();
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

it('shows banked RESET, credit balance and selected continuation beside an exhausted quota', () => {
  const { message, data, quota, window } = capacityDigest();
  window.remaining_percent = 0; window.state = 'exhausted';
  quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 3, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35921.130636 };
  data.throttling = { [message.digest!.project]: creditPolicy() };
  const en = humanDigest(message, 'en', 'UTC');
  for (const fact of ['🟡 codex:', '0% left', 'banked RESET: 3 available', 'credits: balance 35921.130636',
    'ordinary usage disallowed', 'continuation: credits']) expect(en).toContain(fact);
  expect(en).not.toContain('🔴');
  const ru = humanDigest(message, 'ru');
  for (const fact of ['банк RESET: 3 доступно', 'кредиты: баланс 35921.130636', 'продолжение: кредиты']) expect(ru).toContain(fact);
});

it('reports known, zero and unknown credit/reset facts without inventing continuation', () => {
  const { message, data, quota } = capacityDigest();
  quota.resets = { available_count: 0, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 100 };
  data.throttling = { [message.digest!.project]: { ...creditPolicy(), reasons: [{ ...creditPolicy().reasons[0], bucket: 'claude/300', selectedRemedy: 'reset' }] } };
  let text = humanDigest(message, 'en', 'UTC');
  for (const fact of ['banked RESET: 0', 'credits: balance 100']) expect(text).toContain(fact);
  expect(text).not.toContain('continuation');
  quota.resets = { available_count: null, expires_at: [] };
  quota.pools[0].credits = null;
  text = humanDigest(message, 'en', 'UTC');
  for (const fact of ['banked RESET: unknown', 'credits: unknown']) expect(text).toContain(fact);
  const credit = (value: CapacitySnapshot['products'][number]['quota']['pools'][number]['credits']) => {
    quota.pools[0].credits = value;
    return humanDigest(message, 'en', 'UTC');
  };
  expect(credit({ has_credits: true, unlimited: true })).toContain('credits: unlimited');
  expect(credit({ has_credits: true, unlimited: false })).toContain('credits: available');
  expect(credit({ has_credits: false, unlimited: false })).toContain('credits: none');
  expect(credit({ has_credits: false, unlimited: false, balance: 0 })).toContain('credits: balance 0');
});

it('keeps stale observations unknown and does not turn refusal into blocked continuation', () => {
  const { message, data, quota, window } = capacityDigest();
  Object.assign(window, { remaining_percent: 0, state: 'exhausted' });
  Object.assign(quota, { ordinary_usage_allowed: false, resets: { available_count: 3, expires_at: [] } });
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 100 };
  quota.status = 'unknown'; quota.freshness = 'last_known'; data.freshness = 'stale';
  data.throttling = { [message.digest!.project]: creditPolicy() };
  let text = humanDigest(message, 'en', 'UTC');
  for (const fact of ['⚪ codex:', 'banked RESET: 3', 'credits: balance 100', 'last known']) expect(text).toContain(fact);
  expect(text).not.toContain('banked RESET: 3 available');
  expect(text).not.toContain('continuation');
  quota.status = 'available'; quota.freshness = 'live'; data.freshness = 'fresh';
  quota.pools[0].credits = { has_credits: false, unlimited: false };
  delete data.throttling;
  text = humanDigest(message, 'en', 'UTC');
  for (const fact of ['🔴 codex', 'ordinary usage disallowed']) expect(text).toContain(fact);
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
    { ...template, id: 'board', data: boardDigestData() as never },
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
