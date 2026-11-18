import { expect, it } from 'vitest';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { renderCapacity } from '../../src/capacity/render-capacity.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

it('renders the same multi-pool quota, reset bank and credit facts only for SUP without mutating them', () => {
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
  const detailed = compactDigest(message.digest!, true);
  const provider = renderCapacity(data).split('\n').find(line => line.startsWith('codex available'))!
    .replace('codex available', 'codex observation: available');
  expect(detailed.replace(/pool \d+: /g, '')).toContain(provider);
  expect(detailed).toContain('Observation: available · fresh\ncodex: unavailable');
  for (const value of ['pool 1: 5h: 0% left, exhausted, resets 11-20 15:45Z', '7d: 34% left',
    'credits 125.5', 'pool 2: 1d: 76% left', 'resets: 2 (11-20, 11-25)']) expect(detailed).toContain(value);
  expect(compactDigest(message.digest!)).not.toMatch(/pool|125.5|34%|resets:/);
  expect(humanDigest(message, 'en')).not.toContain('125.5');
  message.capacityDetail = true;
  expect(humanDigest(message, 'en').replace(/pool \d+: /g, '')).toContain(provider);
  expect(data).toEqual(before);
});

it('labels stale and last-known details without granting current availability or losing unavailable status', () => {
  const message = digestFixture();
  const data = message.digest!.sensors[0].data as CapacitySnapshot;
  data.freshness = 'stale'; data.reason = 'stale';
  const quota = data.products[0].quota;
  quota.status = 'unavailable'; quota.freshness = 'last_known'; quota.age_seconds = 120;
  quota.reason = 'network_error';
  const text = compactDigest(message.digest!, true);
  expect(text).toContain('Observation: available · stale · stale');
  expect(text).toContain('codex: unverified\ncodex observation: unavailable');
  expect(text).toContain('last known 120s');
  expect(text).toContain('network_error');
  quota.age_seconds = null; quota.pools = [];
  expect(compactDigest(message.digest!, true)).toContain('resets: unknown · credits unknown · last known age unknown');
});
