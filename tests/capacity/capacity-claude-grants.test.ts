import * as fixture from '../fixtures/native-quota-fixture.js';
import { expect, it, vi } from 'vitest';
import cliUsage from '../fixtures/claude-cli-usage.json' with { type: 'json' };
import surfaceUsage from '../fixtures/claude-surface-usage.json' with { type: 'json' };
import { collectClaude } from '../../src/capacity/capacity-claude.js';
const grant = { id: 'grant_1', resets_left: 2, usable_now: false, paused: false, clears: ['seven_day'] };
it('reads active unpaused grant totals without inferring eligibility or consuming resets', async () => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, cedar_ember: { eligible: false, next_grant_id: null, grants: [
    grant, { ...grant, ends_at: fixture.reset }, { ...grant, paused: true }, { ...grant, resets_left: 0 },
    { ...grant, starts_at: fixture.reset }, { ...grant, ends_at: new Date(fixture.now).toISOString() },
    { ...grant, starts_at: new Date(fixture.now).toISOString(), ends_at: null },
  ] } });
  expect((await collectClaude()).quota.resets).toEqual({ available_count: 6, expires_at: [new Date(fixture.reset).toISOString()] });
  expect(fixture.nativeState.get).toHaveBeenCalledOnce();
  expect(fixture.nativeState.get.mock.calls[0][0]).toContain('?cedar_ember=1&skip_spend=1');
  expect(fixture.nativeState.get.mock.calls[0][1]).toMatchObject({ headers: { 'user-agent': 'claude-cli/2.1.323 (external, cli)' } });
});
it.each([undefined, {}, { eligible: true, grants: [{ ...grant, resets_left: -1 }] }])('keeps invalid grant bank %j unknown while reading ordinary windows', async cedar_ember => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, cedar_ember });
  expect((await collectClaude()).quota).toMatchObject({ status: 'available', resets: null });
});
it('reports a validated empty bank as zero', async () => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, cedar_ember: { eligible: true, grants: [] } });
  expect((await collectClaude()).quota.resets).toEqual({ available_count: 0, expires_at: [] });
});

it('keeps a surface-restricted empty bank unknown instead of reporting zero', async () => {
  fixture.nativeState.httpReply.body = JSON.stringify(surfaceUsage);
  expect((await collectClaude()).quota).toMatchObject({ status: 'available', freshness: 'live', resets: null });
});

it.each([0, 2])('never republishes historical Claude bank count %s after rate limiting and restart', async count => {
  fixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 },
    cedar_ember: { eligible: true, grants: [{ ...grant, resets_left: count }] } });
  expect((await collectClaude()).quota.resets?.available_count).toBe(count);
  fixture.nativeState.httpReply.status = 429;
  fixture.nativeState.httpReply.headers = { 'retry-after': '10' };
  expect((await collectClaude()).quota).toMatchObject({ freshness: 'last_known', reason: 'provider_rate_limited', resets: null });
  vi.resetModules();
  const restarted = await import('../../src/capacity/capacity-claude.js');
  vi.setSystemTime(fixture.now + 9999);
  expect((await restarted.collectClaude()).quota).toMatchObject({ freshness: 'last_known', reason: 'rate_limit_backoff', resets: null });
  expect(fixture.nativeState.get).toHaveBeenCalledTimes(2);
  vi.setSystemTime(fixture.now + 10000);
  fixture.nativeState.httpReply.status = 200;
  expect((await restarted.collectClaude()).quota.resets?.available_count).toBe(count);
});

it('reads the two available grants from the redacted live CLI-surface response', async () => {
  vi.setSystemTime(Date.parse('2026-11-13T15:30:00Z'));
  fixture.credential('PRIVATE_TOKEN', Date.now() + 60000);
  fixture.nativeState.httpReply.body = JSON.stringify(cliUsage);
  const quota = (await collectClaude()).quota;
  expect(quota).toMatchObject({ status: 'available', freshness: 'live',
    resets: { available_count: 2, expires_at: ['2027-03-09T07:59:00.000Z', '2027-03-09T07:59:00.000Z'] } });
  expect(JSON.stringify(quota)).not.toContain('redacted_');
});
