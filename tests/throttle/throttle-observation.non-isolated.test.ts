import { expect, it } from 'vitest';
import { throttleBuckets } from '../../src/throttle/throttle-observation.js';
import { throttleNow, throttlePolicy, throttleReset, throttleSnapshot } from '../fixtures/throttle-fixture.js';

it('uses the least matching pool, without guessing account/model identities', () => {
  const snapshot = throttleSnapshot();
  const quota = snapshot.products[0].quota;
  const other = structuredClone(quota.pools[0]);
  other.windows[0].remaining_percent = 2;
  quota.pools.push(other);
  expect(throttleBuckets(throttlePolicy(), snapshot, 300000, throttleNow)[0]).toMatchObject({ key: 'codex/300', remaining: 2, fresh: true, reset: throttleReset });
  other.windows[0].window_minutes = 10080;
  expect(throttleBuckets(throttlePolicy(), snapshot, 300000, throttleNow)[0].remaining).toBe(19);
});

it('does not treat unknown, partial, expired, future or stale quota observations as available', () => {
  const snapshot = throttleSnapshot();
  const quota = snapshot.products[0].quota;
  const observe = () => throttleBuckets(throttlePolicy(), snapshot, 100, throttleNow)[0];
  for (const observed_at of [null, new Date(throttleNow + 1).toISOString(), new Date(throttleNow - 101).toISOString()]) {
    quota.observed_at = observed_at;
    expect(observe().fresh).toBe(false);
  }
  quota.observed_at = new Date(throttleNow).toISOString();
  quota.freshness = 'last_known'; expect(observe().fresh).toBe(false);
  quota.freshness = 'live'; quota.status = 'unknown'; expect(observe().fresh).toBe(false);
  quota.status = 'available';
  quota.pools[0].windows[0].resets_at = new Date(throttleNow).toISOString();
  expect(observe()).toMatchObject({ remaining: null, reset: null, fresh: false });
  quota.pools[0].windows[0].resets_at = null;
  expect(observe()).toMatchObject({ remaining: 19, reset: null, fresh: true });
  quota.pools[0].windows[0].state = 'expired_window'; expect(observe().remaining).toBeNull();
  quota.pools[0].windows[0].remaining_percent = null; expect(observe().fresh).toBe(false);
  quota.pools = []; expect(observe()).toMatchObject({ remaining: null, fresh: false });
  snapshot.products = []; expect(observe()).toMatchObject({ remaining: null, reset: null, observedAt: null, fresh: false });
});

it('still throttles a known low matching window when a sibling pool has expired', () => {
  const snapshot = throttleSnapshot(4);
  const quota = snapshot.products[0].quota;
  const expired = structuredClone(quota.pools[0]);
  expired.windows[0].resets_at = new Date(throttleNow).toISOString();
  quota.pools.unshift(expired);
  expect(throttleBuckets(throttlePolicy(), snapshot, 100, throttleNow)[0]).toMatchObject({ remaining: 4, fresh: true, reset: throttleReset });
});

it('keeps independent GitHub percentages and unknown buckets and rejects zero denominators', () => {
  const policy = throttlePolicy();
  const thresholds = policy.providers.codex!.windows[0].thresholds;
  policy.providers = {};
  policy.github = { core: { thresholds }, graphql: { thresholds } };
  const snapshot = throttleSnapshot();
  const observe = () => throttleBuckets(policy, snapshot, 100, throttleNow);
  expect(observe().map(bucket => bucket.remaining)).toEqual([null, null]);
  snapshot.github = { remaining: 100, limit: 1000, resets_at: throttleReset };
  snapshot.githubGraphql = { remaining: 50, limit: 5000, resets_at: throttleReset };
  expect(observe().map(bucket => bucket.remaining)).toEqual([10, 1]);
  snapshot.github.limit = 0; expect(observe()[0]).toMatchObject({ remaining: null, fresh: false });
  snapshot.github.limit = 1; snapshot.github.remaining = 2; expect(observe()[0].remaining).toBe(100);
  snapshot.github.remaining = -1; expect(observe()[0].remaining).toBe(0);
  snapshot.github.resets_at = new Date(throttleNow).toISOString(); expect(observe()[0].fresh).toBe(false);
  expect(throttleBuckets(policy, snapshot, 100, throttleNow, throttleNow + 1)[1].fresh).toBe(false);
});
