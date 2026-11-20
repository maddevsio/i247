import { expect, it, vi } from 'vitest';
import { quotaAdvice } from '../../src/notifications/quota-advice.js';
import { projectedThrottle } from '../../src/throttle/throttle-runtime.js';
import { throttleSchema, type ThrottleLevel } from '../../src/config/throttle-schema.js';
import { configuration } from '../fixtures/config-fixture.js';
import { digestFixture } from '../fixtures/digest-fixture.js';

const english = { language: 'en', timezone: 'UTC', ru: false };
const russian = { language: 'ru', timezone: 'Europe/Moscow', ru: true };
const now = '2026-11-20T15:00:00Z';

function settings(options: Partial<ThrottleLevel>) {
  const threshold: ThrottleLevel = { id: 'low', belowPercent: 20, recoverPercent: 25, strategy: 'notify', ...options };
  return { windows: [{ windowMinutes: 300, thresholds: [threshold] }] };
}

function measured(remaining: number) {
  const project = configuration();
  const data = digestFixture().digest!.sensors[0].data as Parameters<typeof quotaAdvice>[0];
  const { quota } = data.products[0], window = quota.pools[0].windows[0];
  Object.assign(window, { remaining_percent: remaining });
  quota.observed_at = now;
  data.github = null; data.githubGraphql = null;
  function apply(policy: unknown) {
    project.capacity.throttle = throttleSchema.parse(policy);
    vi.useFakeTimers().setSystemTime(new Date(now));
    try {
      const status = projectedThrottle(project, data)!;
      data.throttling = { [project.id]: status };
      return status;
    } finally { vi.useRealTimers(); }
  }
  const render = (display = english) => quotaAdvice(data, project.id, display).join('\n');
  function expectTranslations(expectedEnglish: string, expectedRussian: string) {
    expect(render()).toContain(expectedEnglish);
    expect(render(russian)).toContain(expectedRussian);
  }
  return { data, quota, window, apply, render, expectTranslations };
}

it('renders the selected remedy without converting notify, visibility or credit policy into stop', () => {
  const { quota, apply, render, expectTranslations } = measured(5);
  const codex = settings({ strategy: 'notify' });
  apply({ providers: { codex } });
  expect(render()).toBe('Codex · five-hour quota 5%. Configured action: notify.');
  expect(render(russian)).toContain('Настроенное действие: уведомление.');
  apply({ providers: { codex: { ...codex, spendCredits: true } } });
  expectTranslations('Threshold crossed in observation mode.', 'Порог превышен в режиме наблюдения.');
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 10 };
  apply({ providers: { codex: { ...codex, onThreshold: ['credits', 'notify'] } } });
  expectTranslations('Policy permits continuation on credits.', 'Политика разрешает продолжение за кредиты.');
});

it('renders a configured implementer cap, available reset remedy and a stop with unknown time', () => {
  const { quota, window, apply, expectTranslations } = measured(5);
  const codex = settings({ strategy: 'narrow', maxImplementers: 2 });
  codex.windows[0].thresholds.push({ id: 'extra', belowPercent: 10, recoverPercent: 15, strategy: 'narrow', maxImplementers: 3 });
  apply({ providers: { codex } });
  expectTranslations('observe the Codex cap of 2 implementers until 20.11 15:45 GMT', 'соблюдай лимит для Codex — 2 исполнителей');
  quota.resets = { available_count: 3, expires_at: [] };
  apply({ providers: { codex: { ...settings({ strategy: 'notify' }), onThreshold: ['reset', 'notify'] } } });
  expectTranslations('reset the Codex quota via capacity-reset', 'сброс квоты Codex через capacity-reset');
  window.resets_at = null;
  apply({ providers: { codex: settings({ strategy: 'stop' }) } });
  expectTranslations('pause new Codex assignments (reset time unknown).', 'приостанови новые назначения на Codex (время сброса неизвестно).');
});

it('uses configured matching windows and identifies absent measurements by bucket', () => {
  const { data, quota, window, apply, render } = measured(25);
  quota.pools[0].windows.push({ ...window, window_minutes: 10080, remaining_percent: null });
  const codex = settings({ strategy: 'stop' });
  codex.windows.push({ ...codex.windows[0], windowMinutes: 10080 });
  const providers = { codex, claude: { windows: [{ ...codex.windows[0], windowMinutes: 1440 }] } };
  const github = { core: { thresholds: codex.windows[0].thresholds } };
  apply({ providers, github });
  expect(render()).toContain('Codex · five-hour quota 25%. No action required.\nCodex · weekly quota: remaining quota incompletely measured.');
  window.remaining_percent = 0;
  apply({ providers, github });
  expect(render()).toContain('Codex · five-hour quota 0%. Act: pause new Codex assignments');
  expect(render()).toContain('Codex · weekly quota: remaining quota incompletely measured.');
  expect(render()).toContain('Claude · 1440-minute quota: remaining quota unmeasured.');
  expect(render(russian)).toContain('Claude · квота за 1440 мин: остаток не измерен.');
  expect(render()).toContain('GitHub · core: remaining quota unmeasured.');
  window.remaining_percent = null;
  apply({ providers, github });
  expect(render()).toContain('Codex · five-hour quota: remaining quota incompletely measured.');
  expect(render(russian)).toContain('остаток измерен не полностью');
  data.github = { remaining: 1, limit: 100, resets_at: '2026-11-20T16:00:00Z' };
  data.freshness = 'stale';
  apply({ github });
  expect(render()).toContain('GitHub · core 1%. Act: apply the configured GitHub stop');
  expect(render(russian)).toContain('примени настроенную остановку для GitHub');
  data.github.remaining = 25;
  apply({ github });
  expect(render()).toContain('GitHub · core 25/100. No action required.');
});

it('keeps observation gaps and ordinary-use facts distinct from a fresh policy action', () => {
  const { data, quota, window, apply, render } = measured(5);
  const codex = settings({ strategy: 'stop' });
  expect(render()).toBe('');
  const status = apply({ providers: { codex } });
  const breach = status.reasons[0];
  status.reasons.push({ ...breach, key: 'codex/300/other', below: 23, strategy: 'notify' });
  expect(render()).not.toContain('notify');
  status.reasons.pop();
  breach.freshness = 'last_known';
  quota.status = 'unknown'; quota.reason = 'network_error';
  expect(render()).toBe('Codex · quota unknown: network_error. Decide using the available evidence.');
  breach.freshness = 'fresh';
  expect(render()).not.toContain('Act:');
  quota.status = 'available'; quota.reason = null; quota.freshness = 'last_known';
  expect(render(russian)).toContain('текущее измерение отсутствует');
  quota.freshness = 'live'; data.freshness = 'stale';
  expect(render()).toContain('current measurement missing');
  data.freshness = 'fresh'; data.throttling = undefined;
  quota.ordinary_usage_allowed = false;
  expect(render()).toBe('Codex · source disallows ordinary usage.');
  expect(render(russian)).toBe('Codex · источник запрещает обычное использование.');
  quota.ordinary_usage_allowed = null;
  window.state = 'expired_window';
  expect(render()).toContain('remaining quota unmeasured');
});
