import { expect, it } from 'vitest';
import * as ownerNativeQuotaFixture from '../fixtures/native-quota-fixture.js';
import { claudeUsage } from '../../src/capacity/claude.js';

it('supports flat null windows, fractional rounding and expiry', async () => {
  let usage: unknown = { limits: [], five_hour: null, seven_day: { utilization: 99.9, resets_at: null } };
  expect(claudeUsage(usage).pools[0].windows[0]).toMatchObject({ used_percent: 99, remaining_percent: 1, window_minutes: 10080 });
  usage = { limits: [
    { kind: 'session', percent: 100.4, resets_at: ownerNativeQuotaFixture.reset },
    { kind: 'weekly_all', percent: 50, resets_at: new Date(ownerNativeQuotaFixture.now).toISOString() },
    { kind: 'weekly_scoped', percent: 5, resets_at: ownerNativeQuotaFixture.reset },
  ], five_hour: { utilization: 90, resets_at: ownerNativeQuotaFixture.reset } };
  expect(claudeUsage(usage).pools.flatMap(pool => pool.windows)).toMatchObject([
    { state: 'exhausted', used_percent: 100 }, { state: 'expired_window', remaining_percent: null }, { window_minutes: 10080, used_percent: 5 },
  ]);
});

it('keeps Claude scoped and account-wide windows separate and handles optional limit groups', async () => {
  let usage: unknown = { limits: [
    { kind: 'weekly_scoped', percent: 1100, resets_at: Date.parse(ownerNativeQuotaFixture.reset) / 1000 },
    { kind: 'other', group: 'session', percent: -5 },
    { kind: 'other_week', group: 'weekly', percent: 40 },
    { kind: 'unknown_window', percent: 30 },
    { kind: 'ignored', percent: null },
  ] };
  const pools = claudeUsage(usage).pools;
  expect(pools).toHaveLength(2);
  expect(pools[0].windows).toMatchObject([
    { window_minutes: 300, used_percent: 0, resets_at: null }, { window_minutes: 10080 }, { window_minutes: null },
  ]);
  expect(pools[1].windows[0]).toMatchObject({ window_minutes: 10080, used_percent: 1000 });
  usage = { limits: [{ kind: 'weekly_scoped', percent: 50 }] };
  expect(claudeUsage(usage).pools).toHaveLength(1);
});

it('supports flat scoped keys and rejects excessive account windows', async () => {
  let usage: unknown = { five_hour: { utilization: 3 }, seven_day_sonnet: { utilization: 4, resets_at: ownerNativeQuotaFixture.reset }, ignored: 'PRIVATE' };
  expect(claudeUsage(usage).pools[0].windows).toMatchObject([{ window_minutes: 300 }, { window_minutes: 10080 }]);
  usage = { limits: Array.from({ length: 9 }, () => ({ kind: 'session', percent: 5 })) };
  expect(() => claudeUsage(usage)).toThrow('schema_mismatch');
});
