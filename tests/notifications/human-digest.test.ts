import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { t3CliDriver } from '../../src/schedules/schedule-driver.js';
import { digestFixture, boardDigestData } from '../fixtures/digest-fixture.js';
import { capacityResultSchema, type CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { ThrottleStatus } from '../../src/config/throttle-schema.js';
import { hostLoadHumanBrief } from '../../src/sensors/host-load.js';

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

function unknownProduct(product: 'codex' | 'claude' | 'kimi') {
  return { product, quota: {
    status: 'unknown', reason: null, source: null, observed_at: null, ordinary_usage_allowed: null,
    freshness: 'live', age_seconds: null, pools: [],
  } };
}

/** Exact owner screenshot: codex/claude/kimi unknown, opencode 30/69/74, resets converted from GMT+3. */
function ownerMessage() {
  const message = digestFixture();
  const template = message.digest!.sensors[0];
  message.digest!.project = 'i247';
  const data = capacityResultSchema.parse({
    source: 'builtin', status: 'available', reason: null, observed_at: '2026-11-16T15:00:00Z',
    freshness: 'fresh', cached: false,
    products: [
      unknownProduct('codex'),
      unknownProduct('claude'),
      { product: 'opencode', quota: {
        status: 'available', reason: null, source: 'opencode.zen_go_usage', observed_at: '2026-11-16T15:00:00Z',
        ordinary_usage_allowed: true, freshness: 'live', age_seconds: 0,
        pools: [{ windows: [
          { window_minutes: 300, used_percent: 70, remaining_percent: 30, resets_at: '2026-11-16T19:01:00Z', state: 'open' },
          { window_minutes: 10080, used_percent: 31, remaining_percent: 69, resets_at: '2026-11-23T00:00:00Z', state: 'open' },
          { window_minutes: null, used_percent: 26, remaining_percent: 74, resets_at: '2026-12-15T18:41:00Z', state: 'open' },
        ] }],
      } },
      unknownProduct('kimi'),
    ],
    github: null, githubGraphql: null,
  });
  message.digest!.sensors = [
    { ...template, id: 'capacity', status: 'observed', data },
    { ...template, id: 'host-load', status: 'observed', data: { load5: 6, cpus: 8 } as never },
    { ...template, id: 'board', status: 'observed', data: { tasks: 26, actionable: 7, openPrs: 2,
      stages: { implementation: 25, ci: 0, review: 1, delivery: 0, done: 0 }, ready: 3, waiting: 1, backlog: 22 } as never },
  ] as never;
  return message;
}

it('renders the owner host line with a localized decimal and honest unknown', () => {
  expect(hostLoadHumanBrief({ load5: 6, cpus: 8 }, 'ru')).toBe('Нагрузка (5 мин): 6,0 / 8 CPU; CPU: неизвестно');
  expect(hostLoadHumanBrief({ load5: 6, cpus: 8 }, 'en')).toBe('Host load (5m): 6.0 / 8 CPU; CPU: unknown');
  expect(hostLoadHumanBrief({ load5: null, cpus: 8 }, 'ru')).toBe('Нагрузка (5 мин): неизвестно / 8 CPU; CPU: неизвестно');
  expect(hostLoadHumanBrief({ load5: null, cpus: 8 }, 'en')).toBe('Host load (5m): unknown / 8 CPU; CPU: unknown');
});

it('renders the exact owner screenshot fixture with unknowns, opencode windows and canonical board', () => {
  expect(humanDigest(ownerMessage(), 'ru', 'Europe/Moscow')).toBe(`<b>Сводка · i247</b>
<b>Квоты · GMT+3</b>

<b>⚪ codex: неизвестно</b>

<b>⚪ claude: неизвестно</b>

<b>🟢 opencode</b>
5 ч: 30% осталось · сброс: 16.11, 22:01
7 д: 69% осталось · сброс: 23.11, 03:00
74% осталось · сброс: 15.12, 21:41

<b>⚪ kimi: неизвестно</b>

<b>Хост</b>
Нагрузка (5 мин): 6 / 8 CPU
CPU: неизвестно (среднее)

<b>Задачи · открыто 26</b>
Разработка: 25 · Ревью: 1
CI: 0 · Доставка: 0
Завершено: 0
Готовы: 3 · Ожидают: 1
Бэклог: 22 · Открытые PR: 2
Этапы: только начатая работа · Готовы/Ожидают/Бэклог могут пересекаться`);
});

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
      text: '<b>Сводка · i247&lt;&amp;&gt;</b>\n<b>Квоты · GMT+3</b>\n\n<b>🟢 codex</b>\n5 ч: 45% осталось · сброс: 20.11, 18:45\n\n<b>GitHub</b>\n🟡 GraphQL: 10/5000\nсброс: 20.11, 18:45' });
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', format: 'compact' }, http).send(message);
    expect(JSON.parse(http.mock.calls[1][1]!.body as string)).toEqual({ chat_id: 'fixture', text: message.message });
  } finally { vi.unstubAllEnvs(); execute.mockRestore(); }
});

it('shows low, exhausted, unknown and multiple quota windows without inventing observations', () => {
  const { message, sensor, quota, window } = capacityDigest();
  window.remaining_percent = 10; window.resets_at = null; window.window_minutes = null;
  sensor.actNow = true;
  expect(humanDigest(message, 'en', 'UTC')).toBe('<b>Digest · i247&lt;&amp;&gt;</b>\n<b>Quotas</b>\n\n<b>🟡 codex</b>\n10% left · reset: unknown\n\n⚠️ Action needed');
  window.state = 'exhausted';
  expect(humanDigest(message, 'ru')).toContain('🔴 codex');
  window.state = 'open'; window.remaining_percent = 0;
  expect(humanDigest(message, 'en')).toContain('🔴 codex');
  window.remaining_percent = null;
  expect(humanDigest(message, 'en')).toContain('⚪ codex</b>\nunknown · reset: unknown');
  window.remaining_percent = 50; quota.status = 'unknown';
  expect(humanDigest(message, 'en')).toContain('⚪ codex');
  quota.status = 'available'; quota.ordinary_usage_allowed = false;
  expect(humanDigest(message, 'en')).toContain('🔴 codex');
  quota.ordinary_usage_allowed = null;
  quota.pools[0].windows.push({ ...window });
  expect(humanDigest(message, 'en').match(/50% left/g)).toHaveLength(1);
  expect(quota.pools[0].windows).toHaveLength(2);
  quota.pools = [];
  expect(humanDigest(message, 'en')).toContain('⚪ codex: unknown');
  quota.pools = [{ windows: [], credits: { has_credits: true, unlimited: false } }];
  const withCredit = humanDigest(message, 'en');
  expect(withCredit).toContain('⚪ codex');
  expect(withCredit).toContain('credits: available');
  expect(withCredit).not.toContain('codex: unknown');
  quota.pools = [{ windows: [{ window_minutes: 90, used_percent: 50, remaining_percent: 50, resets_at: null, state: 'open' }] }];
  expect(humanDigest(message, 'en')).toContain('90 min: 50% left');
});

it('shows banked RESET, credit balance and selected continuation beside an exhausted quota', () => {
  const { message, data, quota, window } = capacityDigest();
  window.remaining_percent = 0; window.state = 'exhausted';
  quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 3, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35921.130636 };
  data.throttling = { [message.digest!.project]: creditPolicy() };
  const en = humanDigest(message, 'en', 'UTC');
  for (const fact of ['🟡 codex', '0% left', 'banked RESET: 3 available', 'credits: balance 35,921.13',
    'ordinary usage: disallowed', 'continuation: credits']) expect(en).toContain(fact);
  expect(en).not.toContain('🔴');
  const ru = humanDigest(message, 'ru');
  for (const fact of ['банк RESET: 3 доступно', 'кредиты: баланс 35 921,13', 'продолжение: кредиты']) expect(ru).toContain(fact);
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
  for (const fact of ['⚪ codex', 'banked RESET: 3', 'credits: balance 100', 'last known']) expect(text).toContain(fact);
  expect(text).not.toContain('banked RESET: 3 available');
  expect(text).not.toContain('continuation');
  quota.status = 'available'; quota.freshness = 'live'; data.freshness = 'fresh';
  quota.pools[0].credits = { has_credits: false, unlimited: false };
  delete data.throttling;
  text = humanDigest(message, 'en', 'UTC');
  for (const fact of ['🔴 codex', 'ordinary usage: disallowed']) expect(text).toContain(fact);
});

it('names the timezone once when offsets agree and per reset when they differ', () => {
  const { message, quota, window } = capacityDigest();
  window.resets_at = '2026-11-01T05:30:00Z';
  quota.pools[0].windows.push({ ...window, resets_at: '2026-11-01T06:30:00Z' });
  const text = humanDigest(message, 'en', 'America/New_York');
  expect(text.split('\n')[1]).toBe('<b>Quotas</b>');
  expect(text).toContain('11/01, 01:30 EDT');
  expect(text).toContain('11/01, 01:30 EST');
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
    expect(message.message).toContain('\n\nhost load 2.0 (5m) / 4 CPU; CPU: unknown\n\nboard: open tasks=7');
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF' }, http, 'ru').send(message);
    expect(http).toHaveBeenCalledTimes(1);
    const text = JSON.parse(http.mock.calls[0][1]!.body as string).text;
    expect(text).toContain('Квоты');
    expect(text).toContain('\n\n<b>Хост</b>\nНагрузка (5 мин): 2 / 4 CPU\nCPU: неизвестно (среднее)');
    expect(text).toContain('\n\n<b>Задачи · открыто 7</b>\nРазработка: 4 · Ревью: 1\nCI: 1 · Доставка: 1\nГотовы: 2 · Ожидают: 1\nБэклог: 0 · Открытые PR: 2');
    expect(humanDigest(message, 'en')).toContain('\n\n<b>Board · open 7</b>');
    expect(humanDigest(message, 'en')).toContain('\n\n<b>Host</b>\nLoad (5m): 2 / 4 CPU\nCPU: unknown (average)');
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

it('delivers the same team evaluation once and escapes observed worker text at the HTML boundary', () => {
  const message = digestFixture();
  message.digest!.teamAdvice = { desiredProductive: 2, hardLimit: 4, productive: 0, waiting: 0, unknown: 1,
    workers: [{ issue: 7, role: 'implementer', owner: 'worker<&>', threadId: 'thread-7', state: 'unknown' }],
    opportunity: { condition: 'uncertain-opportunity', issues: [7], signature: 'a'.repeat(64) },
    advice: [{ condition: 'uncertain-opportunity', kind: 'check-applicability', role: 'planner', issues: [7],
      message: 'Check dependencies, capacity and resource ownership for #7 before assignment.' }] };
  const text = humanDigest(message, 'en', 'UTC');
  expect(text.split('Team:')).toHaveLength(2);
  expect(text).toContain('worker&lt;&amp;&gt; · implementer · #7: unknown');
  expect(text).not.toContain('&amp;lt;');
  expect(text).toContain('planner: Check dependencies, capacity and resource ownership for #7 before assignment.');
  expect(text).toContain('⚠️ Action needed');
});
