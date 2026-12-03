import { expect, it } from 'vitest';
import { capacityLines } from '../../src/notifications/capacity-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { renderCapacity } from '../../src/capacity/render-capacity.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

it('renders plain SUP provider groups and local window times from the same facts without granting paid continuation', () => {
  const message = digestFixture();
  const data = message.digest!.sensors[0].data as CapacitySnapshot;
  const quota = data.products[0].quota;
  const window = quota.pools[0].windows[0];
  quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 2, expires_at: ['2026-11-20T00:00:00Z', '2026-11-25T00:00:00Z'] };
  quota.pools = [
    { windows: [{ ...window, remaining_percent: 0, state: 'exhausted' },
      { ...window, window_minutes: 10080, remaining_percent: 34 }], credits: { has_credits: true, unlimited: false, balance: 125.5 } },
    { windows: [{ ...window, window_minutes: 1440, remaining_percent: 76 }] },
  ];
  const before = structuredClone(data);
  const detailed = compactDigest(message.digest!, true, 'ru', 'Europe/Moscow');
  expect(detailed).toContain('Ресурсы · i247<&> · Europe/Moscow\ncodex: обычная квота ограничена');
  for (const line of ['Пул 1 · 5h: осталось 0% · сброс 20.11 18:45 GMT+3',
    'Пул 1 · 7d: осталось 34% · сброс 20.11 18:45 GMT+3', 'Пул 1 · Кредиты 125.5',
    'Пул 2 · 1d: осталось 76% · сброс 20.11 18:45 GMT+3',
    'Банк RESET: 2 (20.11 03:00 GMT+3, 25.11 03:00 GMT+3)']) expect(detailed.split('\n')).toContain(line);
  expect(detailed).not.toMatch(/codex: unavailable|недоступен|продолжение|<b>|⚠️|9220|71%/);
  expect(renderCapacity(data)).toContain('credits 125.5');
  expect(compactDigest(message.digest!)).not.toMatch(/Пул|125.5|34%|resets:/);
  expect(humanDigest(message, 'en')).toContain('125.5');
  expect(data).toEqual(before);
});

it('keeps unknown and unavailable provider observations on one line with honest last-known status', () => {
  const message = digestFixture();
  const data = message.digest!.sensors[0].data as CapacitySnapshot;
  data.freshness = 'stale';
  const quota = data.products[0].quota;
  quota.status = 'unavailable'; quota.freshness = 'last_known'; quota.age_seconds = 120;
  quota.reason = 'network_error';
  const text = compactDigest(message.digest!, true, 'en', 'UTC');
  expect(text).toContain('Observation: stale\ncodex: observation unavailable · last known (120s) · network_error');
  expect(text).not.toMatch(/45%|Credits|RESET/);
  quota.status = 'unknown'; quota.age_seconds = null;
  expect(compactDigest(message.digest!, true, 'ru', 'UTC')).toContain('codex: неизвестно');
  expect(compactDigest(message.digest!, true, 'ru', 'UTC').split('\n').filter(line => line.startsWith('codex'))).toHaveLength(1);
});

it('shows unknown window facts, expired observations and exact credit balances in the selected timezone', () => {
  const message = digestFixture();
  const data = message.digest!.sensors[0].data as CapacitySnapshot;
  const quota = data.products[0].quota;
  Object.assign(quota.pools[0].windows[0], { window_minutes: null, remaining_percent: null, resets_at: null, state: 'expired_window' });
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 9220.27 };
  const text = compactDigest(message.digest!, true, 'en', 'America/New_York');
  expect(text).toContain('Capacity · i247<&> · America/New_York\ncodex: ordinary quota unverified');
  expect(text).toContain('window: remaining unknown · reset unknown · expired window');
  expect(text).toContain('Credits 9220.27\nRESET bank: unknown');
  expect(text).not.toContain('credits continuation');
  expect(compactDigest(message.digest!, true, 'ru', 'UTC')).toContain('окно: осталось неизвестно · сброс неизвестно · окно истекло');
});

it('retains a configured timezone in the legacy compact capacity heading', () => {
  const data = digestFixture().digest!.sensors[0].data as CapacitySnapshot;
  const compact = capacityLines(data, 'fixture', 'ru', 'America/New_York')[0];
  expect(compact.split('\n')[0]).toBe('Ресурсы · America/New_York');
  expect(compact).not.toMatch(/45%|RESET|Credits/);
  const english = capacityLines(data, 'fixture', 'en', 'America/New_York', true);
  expect(capacityLines(data, 'fixture', 'de-DE', 'America/New_York', true)).toEqual(english);
  expect(capacityLines(data, 'fixture', 'RU-RU', 'America/New_York', true))
    .toEqual(capacityLines(data, 'fixture', 'ru', 'America/New_York', true));
});

it('identifies the OpenCode Go monthly limit and reset in both role feeds and Telegram', () => {
  const message = digestFixture();
  const report = message.digest!;
  const data = report.sensors[0].data as CapacitySnapshot;
  const quota = data.products[0].quota, window = quota.pools[0].windows[0];
  data.products = [{ product: 'opencode', quota: { ...quota, source: 'opencode.zen_go_usage', pools: [{ windows: [
    { ...window, window_minutes: 300, remaining_percent: 100 },
    { ...window, window_minutes: 10080, remaining_percent: 22 },
    { ...window, window_minutes: null, remaining_percent: 0, state: 'exhausted', resets_at: '2026-12-01T00:00:00Z' },
  ] }] } }];

  const sup = compactDigest(report, true, 'en', 'UTC');
  const crd = compactDigest(report, false, 'en', 'UTC', { thresholds: {} });
  const telegram = humanDigest(message, 'en', 'UTC');
  for (const rendered of [sup, crd, telegram]) {
    expect(rendered).toContain('opencode: monthly quota exhausted (0%) · reset 01.12 00:00 GMT+0');
    expect(rendered.match(/\b0%/g)).toHaveLength(1);
    expect(rendered.match(/01.12 00:00 GMT\+0/g)).toHaveLength(1);
  }
  for (const rendered of [sup, telegram]) {
    expect(rendered).toContain('5h: remaining 100%');
    expect(rendered).toContain('7d: remaining 22%');
  }
  const monthly = data.products[0].quota.pools[0].windows[2];
  monthly.resets_at = null;
  expect(compactDigest(report, false, 'en', 'UTC')).toContain('monthly quota exhausted (0%) · reset unknown');
  Object.assign(monthly, { state: 'expired_window', remaining_percent: null });
  const expired = compactDigest(report, true, 'en', 'UTC');
  expect(expired).toContain('monthly quota: remaining unknown · reset unknown · expired window');
  expect(expired).not.toContain('monthly quota exhausted');
});
