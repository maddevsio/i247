import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { compactDigest } from '../../src/notifications/compact-digest.js';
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

it('renders the owner facts as concise availability and canonical board without quota or host counters', () => {
  const text = humanDigest(ownerMessage(), 'ru', 'Europe/Moscow');
  expect(text).toContain('<b>Ресурсы · Europe/Moscow</b>');
  expect(text).toContain('codex: не подтверждено\nclaude: не подтверждено\nopencode: доступно\nkimi: не подтверждено');
  expect(text).toContain('<b>Задачи · открыто 26</b>');
  expect(text).not.toMatch(/CPU|30%|69%|74%|сброс|receipt/);
});

it('renders the same digest as compact T3 text and escaped Russian Telegram HTML at controlled boundaries', async () => {
  const message = digestFixture();
  const execute = vi.spyOn(processes, 'execFileSync').mockReturnValue('');
  const http = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubEnv('BOT_REF', 'fixture'); vi.stubEnv('CHAT_REF', 'fixture');
  try {
    t3CliDriver(['/fixture/t3']).send(message);
    expect(execute.mock.calls[0][1]).toEqual(['thread', 'send', 'owner', '[scheduler] i247<&> · quotas\nCapacity\ncodex: available\nGitHub: limit requests until the budget recovers.\n']);
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', timezone: 'Europe/Moscow' }, http, 'ru').send(message);
    expect(JSON.parse(http.mock.calls[0][1]!.body as string)).toEqual({ chat_id: 'fixture', parse_mode: 'HTML',
      text: '<b>Сводка · i247&lt;&amp;&gt;</b>\n<b>Ресурсы · Europe/Moscow</b>\ncodex: доступно\nGitHub: ограничьте запросы до восстановления бюджета.' });
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', format: 'compact' }, http).send(message);
    expect(JSON.parse(http.mock.calls[1][1]!.body as string)).toEqual({ chat_id: 'fixture', text: message.message });
  } finally { vi.unstubAllEnvs(); execute.mockRestore(); }
});

it('keeps exhausted and unverified capacity distinct while omitting measurements from automatic prose', () => {
  const { message, sensor, quota, window } = capacityDigest();
  window.remaining_percent = 10; window.resets_at = null; window.window_minutes = null;
  sensor.actNow = true;
  expect(humanDigest(message, 'en')).toBe('<b>Digest · i247&lt;&amp;&gt;</b>\n<b>Capacity</b>\ncodex: available\n\n⚠️ Action needed');
  window.state = 'exhausted';
  expect(humanDigest(message, 'en')).toContain('codex: unavailable');
  window.state = 'open'; window.remaining_percent = 0;
  expect(humanDigest(message, 'en')).toContain('codex: unavailable');
  window.remaining_percent = null;
  expect(humanDigest(message, 'en')).toContain('codex: unverified');
  window.remaining_percent = 50; window.state = 'expired_window';
  expect(humanDigest(message, 'en')).toContain('codex: unverified');
  window.state = 'open'; quota.status = 'unknown';
  expect(humanDigest(message, 'en')).toContain('codex: unverified');
  quota.status = 'available'; quota.ordinary_usage_allowed = false;
  expect(humanDigest(message, 'en')).toContain('codex: unavailable');
  quota.ordinary_usage_allowed = null; quota.pools = [];
  expect(humanDigest(message, 'en')).toContain('codex: unverified');
});

it('reports selected credit continuation without dumping balances or granting unselected continuation', () => {
  const { message, data, quota, window } = capacityDigest();
  window.remaining_percent = 0; window.state = 'exhausted';
  quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 3, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35921.130636 };
  data.throttling = { [message.digest!.project]: creditPolicy() };
  const before = JSON.stringify(data);
  const en = humanDigest(message, 'en', 'UTC');
  expect(en).toContain('codex: credits continuation');
  expect(en).not.toMatch(/35921|35,921|RESET|0%|reset:/);
  expect(JSON.stringify(data)).toBe(before);
  expect(humanDigest(message, 'ru')).toContain('продолжение за кредиты');
  message.capacityDetail = true;
  expect(humanDigest(message, 'en')).toContain('ordinary quota limited; credits continuation permitted by policy');
  expect(humanDigest(message, 'en')).toContain('Credits 35921.130636');
  expect(compactDigest(message.digest!, true)).toContain('credits continuation permitted by policy');
  expect(JSON.stringify(data)).toBe(before);
  data.throttling[message.digest!.project].mode = 'stop';
  expect(compactDigest(message.digest!, true)).not.toContain('credits continuation');
  data.throttling[message.digest!.project].mode = 'normal';
  message.capacityDetail = false;
  const reason = data.throttling[message.digest!.project].reasons[0];
  reason.selectedRemedy = 'reset';
  expect(humanDigest(message, 'en')).toContain('codex: unavailable');
  reason.selectedRemedy = 'credits'; reason.freshness = 'last_known';
  expect(humanDigest(message, 'en')).toContain('codex: unavailable');
  reason.freshness = 'fresh'; reason.bucket = 'claude/300';
  expect(humanDigest(message, 'en')).toContain('codex: unavailable');
  quota.freshness = 'last_known';
  expect(humanDigest(message, 'en')).toContain('codex: unverified');
  quota.freshness = 'live'; data.freshness = 'stale';
  expect(humanDigest(message, 'en')).toContain('codex: unverified');
});

it('reports supplied policy restrictions without exposing quota reset clocks', () => {
  const { message, data } = capacityDigest();
  data.throttling = { [message.digest!.project]: { ...creditPolicy(), mode: 'stop' } };
  const text = humanDigest(message, 'en', 'America/New_York');
  expect(text).toContain('Policy: stop');
  expect(text).not.toMatch(/11\/20|15:45|remaining|balance/);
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
    expect(message.message).toContain('\n\nboard: open tasks=7');
    expect(message.message).not.toContain('CPU');
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF' }, http, 'ru').send(message);
    expect(http).toHaveBeenCalledTimes(1);
    const text = JSON.parse(http.mock.calls[0][1]!.body as string).text;
    expect(text).toContain('Ресурсы');
    expect(text).not.toContain('CPU');
    expect(text).toContain('\n\n<b>Задачи · открыто 7</b>\nРазработка: 4 · Ревью: 1\nCI: 1 · Доставка: 1\nГотовы: 2 · Ожидают: 1\nБэклог: 0 · Открытые PR: 2');
    expect(humanDigest(message, 'en')).toContain('\n\n<b>Board · open 7</b>');
    message.digest!.sensors[1].actNow = true;
    expect(humanDigest(message, 'en')).toContain('<b>Host</b>\nConfigured threshold crossed; inspect status before intervention.');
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
