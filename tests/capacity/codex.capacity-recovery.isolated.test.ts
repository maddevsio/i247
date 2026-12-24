import * as fixture from '../fixtures/native-quota-fixture.js';
import { expect, it } from 'vitest';
import { codexQuota } from '../../src/capacity/codex.js';
import { externalCapacitySchema } from '../../src/capacity/schema.js';
import { renderCapacity } from '../../src/capacity/render-capacity.js';

// Sanitized from the read-only account/rateLimits/read response on 2026-11-13.
function recorded() {
  return { availableCount: 3, credits: [1796070614, 1796165861, 1797115897].map(expiresAt =>
    ({ id: 'PRIVATE', status: 'available', expiresAt, title: 'PRIVATE', description: 'PRIVATE' })) };
}

function render(quota: ReturnType<typeof codexQuota>) {
  return renderCapacity({ source: 'builtin', status: 'available', reason: null, observed_at: null,
    freshness: 'fresh', cached: false, products: [{ product: 'codex', quota }] });
}

it('displays recorded banked resets and balance without identities, descriptions or reset consumption', async () => {
  const quota = codexQuota({ ...fixture.limits, rateLimits: { ...fixture.limits.rateLimits, credits: { hasCredits: true, unlimited: false, balance: '35921.1306360000' } }, rateLimitResetCredits: recorded() });
  expect(quota.resets).toEqual({ available_count: 3, expires_at: ['2026-11-30T20:30:14.000Z', '2026-12-01T22:57:41.000Z', '2026-12-12T22:51:37.000Z'] });
  expect(quota.pools[0].credits?.balance).toBe(35921.130636);
  expect(render(quota)).toContain('credits 35.9K · resets: 3 (11-30, 12-01, 12-12)');
  expect(JSON.stringify(quota)).not.toContain('PRIVATE');

});

it.each([{}, { availableCount: 0, credits: [] }, { availableCount: null, credits: null },
  { credits: [{ status: 'consumed', expiresAt: 1796070614 }, { status: 'available', expiresAt: null }, { status: 'available' }] },
])('keeps missing reset observations unknown, preserves zero and omits unavailable expiries: %j', async resets => {
  const quota = codexQuota({ ...fixture.limits, rateLimitResetCredits: resets });
  expect(quota.resets).toEqual({ available_count: 'availableCount' in resets ? resets.availableCount : null, expires_at: [] });
  expect(render(quota)).toContain(`resets: ${quota.resets?.available_count ?? 'unknown'}`);
});

it.each([0, 12.5])('displays small numeric balance %s including zero', async balance => {
  const quota = codexQuota({ ...fixture.limits, rateLimits: { ...fixture.limits.rateLimits, credits: { balance } } });
  expect(render(quota)).toContain(`credits ${balance}`);
});

it.each(['PRIVATE', '-1', -1, '1e999', '9'.repeat(65)])('rejects invalid balances without exposing raw data: %j', async balance => {
  expect(() => codexQuota({ ...fixture.limits, rateLimits: { ...fixture.limits.rateLimits, credits: { balance } } })).toThrow();
});

it('accepts external schema v2 recovery observations, strips metadata and retains v1 compatibility', () => {
  const raw = { schema_version: 2, kind: 'agent_capacity_snapshot', advisory: true, generated_at: new Date(fixture.now).toISOString(), local_cli: [
    { product: 'codex', quota: { status: 'available', reason: null, source: null, observed_at: null, ordinary_usage_allowed: null, pools: [],
      resets: { available_count: 0, expires_at: [], id: 'PRIVATE' } } },
  ] };
  expect(externalCapacitySchema.parse(raw).local_cli[0].quota.resets).toEqual({ available_count: 0, expires_at: [] });
  expect(externalCapacitySchema.safeParse({ ...raw, schema_version: 1 }).success).toBe(true);
  expect(externalCapacitySchema.safeParse({ ...raw, schema_version: 3 }).success).toBe(false);
});
