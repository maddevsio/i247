import { expect, it, vi } from 'vitest';
import * as processes from 'node:child_process';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { capacityLines } from '../../src/notifications/capacity-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { telegramDriver } from '../../src/notifications/telegram-driver.js';
import { t3CliDriver } from '../../src/schedules/schedule-driver.js';
import { digestFixture, boardDigestData } from '../fixtures/digest-fixture.js';
import { capacityResultSchema, type CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { ThrottleStatus } from '../../src/config/throttle-schema.js';
import { creditPolicy } from '../fixtures/notifications/quota-policy.js';
import { readTelegramBody } from '../fixtures/notifications/telegram-request.js';

vi.mock('node:child_process', { spy: true });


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

it('renders acquired quota and host facts under bold human headings while missing board coverage stays unknown and workers are disabled', () => {
  const text = humanDigest(ownerMessage(), 'ru', 'Europe/Moscow');
  for (const part of [
    '<b>Сводка · i247 · Europe/Moscow</b>\n\n<b>Квоты</b>',
    'codex: неизвестно\nclaude: неизвестно\nopencode: обычная квота доступна',
    '5h: осталось 30% · сброс 16.11 22:01 GMT+3',
    '7d: осталось 69%',
    'месячная квота: осталось 74%',
    '\n\n<b>Хост</b>\nCPU: неизвестно · Нагрузка за 5 мин: 6,0 на 8 CPU',
    '\n\n<b>Задачи</b>\nГотовы к работе: неизвестно',
  ]) expect(text).toContain(part);
  expect(text).not.toMatch(/receipt|Триаж|Open PRs|Воркеры/);
});

it('sends one escaped Russian Telegram HTML body while retaining the compact T3 and explicit compact-channel contracts', async () => {
  const message = digestFixture();
  const before = structuredClone(message);
  const execute = vi.spyOn(processes, 'execFileSync').mockReturnValue('');
  const http = vi.fn<typeof fetch>().mockImplementation(async () => new Response('{"ok":true}'));
  vi.stubEnv('BOT_REF', 'fixture'); vi.stubEnv('CHAT_REF', 'fixture');
  try {
    t3CliDriver(['/fixture/t3']).send(message);
    expect(execute.mock.calls[0][1]).toEqual(['thread', 'send', 'owner', '[scheduler] i247<&> · quotas\nCapacity\ncodex: available\nGitHub: budget low.\n']);
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', timezone: 'Europe/Moscow' }, http, 'ru').send(message);
    const body = readTelegramBody(http.mock.calls[0][1]);
    expect(body).toMatchObject({ chat_id: 'fixture', parse_mode: 'HTML' });
    expect(body.text).toContain('<b>Сводка · i247&lt;&amp;&gt; · Europe/Moscow</b>\n\n<b>Квоты</b>');
    expect(body.text).toContain('5h: осталось 45% · сброс 20.11 18:45 GMT+3');
    expect(body.text).not.toContain('&amp;lt;');
    await telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF', format: 'compact' }, http).send(message);
    expect(readTelegramBody(http.mock.calls[1][1])).toEqual({ chat_id: 'fixture', text: message.message });
    expect(message).toEqual(before);
  } finally { vi.unstubAllEnvs(); execute.mockRestore(); }
});

it('keeps ordinary exhaustion, unknown observations and unknown or expired windows distinct', () => {
  const { message, sensor, quota, window } = capacityDigest();
  window.remaining_percent = 10; window.resets_at = null; window.window_minutes = null;
  sensor.actNow = true;
  expect(humanDigest(message, 'en', 'UTC')).toContain('codex: ordinary quota available\nwindow: remaining 10% · reset unknown');
  window.state = 'exhausted';
  expect(humanDigest(message, 'en')).toContain('codex: ordinary quota limited');
  window.state = 'open'; window.remaining_percent = 0;
  expect(humanDigest(message, 'en')).toContain('codex: ordinary quota limited');
  window.remaining_percent = null;
  expect(humanDigest(message, 'en')).toContain('codex: ordinary quota unverified');
  window.remaining_percent = 50; window.state = 'expired_window';
  expect(humanDigest(message, 'en')).toContain('expired window');
  window.state = 'open'; quota.status = 'unknown';
  expect(humanDigest(message, 'en')).toContain('codex: unknown');
  quota.status = 'available'; quota.ordinary_usage_allowed = false;
  expect(humanDigest(message, 'ru')).toContain('обычная квота ограничена');
  quota.ordinary_usage_allowed = null; quota.pools = [];
  expect(humanDigest(message, 'en')).toContain('codex: ordinary quota unverified');
});

it('shows observed balances but grants paid continuation only for a selected fresh permitted policy', () => {
  const { message, data, quota, window } = capacityDigest();
  window.remaining_percent = 0; window.state = 'exhausted'; quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 3, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35921.130636 };
  const withoutPolicy = humanDigest(message, 'en', 'UTC');
  expect(withoutPolicy).toContain('Credits 35921.130636');
  expect(withoutPolicy).not.toContain('credits continuation');
  data.throttling = { [message.digest!.project]: creditPolicy() };
  const before = JSON.stringify(data);
  expect(humanDigest(message, 'en')).toContain('ordinary quota limited; credits continuation permitted by policy');
  expect(humanDigest(message, 'ru')).toContain('продолжение за кредиты разрешено политикой');
  expect(JSON.stringify(data)).toBe(before);
  const policy = data.throttling[message.digest!.project];
  policy.mode = 'stop';
  expect(humanDigest(message, 'en')).not.toContain('credits continuation');
  policy.mode = 'normal';
  const reason = policy.reasons[0];
  reason.selectedRemedy = 'reset';
  expect(humanDigest(message, 'en')).not.toContain('credits continuation');
  reason.selectedRemedy = 'credits'; reason.freshness = 'last_known';
  expect(humanDigest(message, 'en')).not.toContain('credits continuation');
  reason.freshness = 'fresh'; reason.bucket = 'claude/300';
  expect(humanDigest(message, 'en')).not.toContain('credits continuation');
  quota.freshness = 'last_known';
  expect(humanDigest(message, 'en')).toContain('codex: ordinary quota unverified');
  quota.freshness = 'live'; data.freshness = 'stale';
  expect(humanDigest(message, 'en')).toContain('Observation: stale');
  expect(compactDigest(message.digest!)).not.toContain('35921');
});

it('labels retained recovery facts as last known without changing the SUP unknown-provider projection', () => {
  const { message, data, quota } = capacityDigest();
  quota.status = 'unknown'; quota.freshness = 'last_known'; quota.age_seconds = 90;
  quota.pools[0].credits = { balance: 125.5, unlimited: false, has_credits: true };
  quota.resets = { available_count: 2, expires_at: [] };
  const body = humanDigest(message, 'en', 'UTC');
  expect(body).toContain('codex: unknown · last known (90s)');
  expect(body).toMatch(/5h: remaining 45%[\s\S]*Credits 125.5[\s\S]*RESET bank: 2[\s\S]*last known 90s/);
  expect(body).not.toContain('credits continuation');
  expect(capacityLines(data, message.digest!.project, 'en', 'UTC', true)[0]).not.toContain('125.5');
});

it('preserves supplied policy restrictions and the selected local reset time', () => {
  const { message, data } = capacityDigest();
  data.throttling = { [message.digest!.project]: { ...creditPolicy(), mode: 'stop' } };
  const text = humanDigest(message, 'en', 'America/New_York');
  expect(text).toContain('Policy: stop');
  expect(text).toContain('20.11 10:45 GMT-5');
});

it('escapes free text and non-capacity sensors without adding operational instructions to owner layout', () => {
  expect(humanDigest({ role: 'owner', threadId: 'owner', message: '<b>a & b</b>' }, 'en')).toBe('&lt;b&gt;a &amp; b&lt;/b&gt;');
  const message = digestFixture();
  const driver = telegramDriver({ tokenEnv: 'BOT_REF', chatIdEnv: 'CHAT_REF' });
  expect(driver.format!(message)).toContain('<b>Digest');
  message.digest!.sensors[0].id = 'custom<&>';
  message.digest!.sensors[0].status = 'unavailable';
  expect(humanDigest(message, 'en', 'UTC')).toBe('<b>Digest · i247&lt;&amp;&gt; · UTC</b>\n\ncustom&lt;&amp;&gt;: unavailable');
  message.digest!.sensors[0].actNow = true;
  expect(humanDigest(message, 'ru')).not.toContain('⚠️ Требуется действие');
});

it('delivers quota host and task sections in one human message while preserving compact operational text', async () => {
  const message = digestFixture();
  const template = message.digest!.sensors[0];
  message.digest!.sensors.push({ ...template, id: 'host-load', data: { load5: 2, cpus: 4 } as never },
    { ...template, id: 'board', data: boardDigestData() as never });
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
    const text = readTelegramBody(http.mock.calls[0][1]).text;
    for (const heading of ['Квоты', 'Хост', 'Задачи']) expect(text).toContain(`<b>${heading}</b>`);
    expect(text).toContain('Нагрузка за 5 мин: 2,0 на 4 CPU');
    expect(text).toContain('Норма: нет полных данных');
    message.digest!.sensors[1].actNow = true;
    expect(humanDigest(message, 'en')).toContain('<b>Host</b>\nCPU: unknown');
    expect(humanDigest(message, 'en')).not.toContain('⚠️ Action needed');
  } finally { vi.unstubAllEnvs(); execute.mockRestore(); }
});

it('preserves unavailable board and host observations instead of reporting zero', () => {
  const message = digestFixture(); const sensor = message.digest!.sensors[0]; sensor.data = null as never;
  for (const id of ['board', 'host-load']) {
    sensor.id = id; sensor.status = 'pending/slow';
    expect(humanDigest(message, 'en')).toContain(`${id}: pending/slow`);
  }
});

it('omits internal team/triage narratives and never treats its empty worker list as full observed coverage', () => {
  const message = digestFixture();
  message.digest!.sensors.push({ ...message.digest!.sensors[0], id: 'board', data: boardDigestData() });
  message.digest!.teamAdvice = { desiredProductive: 2, hardLimit: 4, productive: 0, waiting: 0, unknown: 1,
    workers: [{ issue: 7, role: 'implementer', owner: 'worker<&>', threadId: 'thread-7', state: 'unknown' }],
    opportunity: { condition: 'uncertain-opportunity', issues: [7], signature: 'a'.repeat(64) },
    advice: [{ condition: 'uncertain-opportunity', kind: 'check-applicability', role: 'planner', issues: [7], message: 'NARRATIVE MUST NOT APPEAR' }] };
  message.activeWorkers = null;
  const text = humanDigest(message, 'en', 'UTC');
  expect(text).not.toMatch(/Team:|worker&lt;|planner|NARRATIVE/);
  expect(text).toContain('<b>Workers</b>\nActive: incomplete data');
  expect(text).not.toContain('Active: 0');
});

it.each([
  ['en', 0, '<b>Workers</b>\nActive: 0'],
  ['ru', 0, '<b>Воркеры</b>\nАктивные: 0'],
  ['ru', null, '<b>Воркеры</b>\nАктивные: нет полных данных'],
] as const)('renders configured worker coverage in %s with count %s', (language, activeWorkers, section) => {
  expect(humanDigest({ ...digestFixture(), activeWorkers }, language, 'UTC')).toContain(section);
});

it('falls back to English headings while preserving the escaped project and supplied timezone', () => {
  const message = { ...digestFixture(), activeWorkers: 0 };
  const english = humanDigest(message, 'en-US', 'UTC');
  expect(english).toContain('<b>Digest · i247&lt;&amp;&gt; · UTC</b>\n\n<b>Quotas</b>');
  expect(english).toContain('<b>Workers</b>\nActive: 0');
  expect(humanDigest(message, 'de-DE', 'UTC')).toBe(english);
});
