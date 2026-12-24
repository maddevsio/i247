import * as fixture from '../fixtures/native-quota-fixture.js';
import { expect, it, vi } from 'vitest';
import cliUsage from '../fixtures/claude-cli-usage.json' with { type: 'json' };
import surfaceUsage from '../fixtures/claude-surface-usage.json' with { type: 'json' };
import { claudeUsage } from '../../src/capacity/claude.js';
const grant = { id: 'grant_1', resets_left: 2, usable_now: false, paused: false, clears: ['seven_day'] };
it('reads active unpaused grant totals without inferring eligibility or consuming resets', async () => {
  const quota = claudeUsage({ five_hour: { utilization: 3 }, cedar_ember: { eligible: false, next_grant_id: null, grants: [
    grant, { ...grant, ends_at: fixture.reset }, { ...grant, paused: true }, { ...grant, resets_left: 0 },
    { ...grant, starts_at: fixture.reset }, { ...grant, ends_at: new Date(fixture.now).toISOString() },
    { ...grant, starts_at: new Date(fixture.now).toISOString(), ends_at: null },
  ] } });
  expect(quota.resets).toEqual({ available_count: 6, expires_at: [new Date(fixture.reset).toISOString()] });
});
it.each([undefined, {}, { eligible: true, grants: [{ ...grant, resets_left: -1 }] }])('keeps invalid grant bank %j unknown while reading ordinary windows', async cedar_ember => {
  const quota = claudeUsage({ five_hour: { utilization: 3 }, cedar_ember });
  expect(quota).toMatchObject({ status: 'available', resets: null });
});
it('reports a validated empty bank as zero', async () => {
  const quota = claudeUsage({ five_hour: { utilization: 3 }, cedar_ember: { eligible: true, grants: [] } });
  expect(quota.resets).toEqual({ available_count: 0, expires_at: [] });
});

it('keeps a surface-restricted empty bank unknown instead of reporting zero', async () => {
  const quota = claudeUsage(surfaceUsage);
  expect(quota).toMatchObject({ status: 'available', freshness: 'live', resets: null });
});

it('reads the two available grants from the redacted live CLI-surface response', async () => {
  vi.setSystemTime(Date.parse('2026-11-13T15:30:00Z'));
  const quota = claudeUsage(cliUsage);
  expect(quota).toMatchObject({ status: 'available', freshness: 'live',
    resets: { available_count: 2, expires_at: ['2027-03-09T07:59:00.000Z', '2027-03-09T07:59:00.000Z'] } });
  expect(JSON.stringify(quota)).not.toContain('redacted_');
});
