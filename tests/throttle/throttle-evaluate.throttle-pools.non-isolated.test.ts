import { throttleReasonsSchema } from '../../src/config/throttle-schema.js';
import { expect, it } from 'vitest';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { throttleBuckets } from '../../src/throttle/throttle-observation.js';
import { throttleNow, throttlePolicy, throttleReset, throttleSnapshot } from '../fixtures/throttle-fixture.js';

const laterReset = '2026-11-13T02:00:00Z';

function matchingPools(second: number) {
  const snapshot = throttleSnapshot(4);
  const sibling = structuredClone(snapshot.products[0].quota.pools[0]);
  sibling.windows[0].remaining_percent = second;
  sibling.windows[0].resets_at = laterReset;
  snapshot.products[0].quota.pools.push(sibling);
  const observe = () => throttleBuckets(throttlePolicy(), snapshot, 100, throttleNow);
  return { snapshot, windows: snapshot.products[0].quota.pools.map(pool => pool.windows[0]), observe, initial: evaluateThrottle(observe(), [], throttleNow) };
}

it('retains stop across anonymous pool selection changes until fresh recovery or conservative reset', () => {
  const { snapshot, observe, initial } = matchingPools(6);
  let state = initial;
  expect(state).toMatchObject({ mode: 'stop', reasons: [{ reset: laterReset }, {}, {}] });
  snapshot.products[0].quota.pools[0].windows[0].remaining_percent = 7;
  state = evaluateThrottle(observe(), throttleReasonsSchema.parse(JSON.parse(JSON.stringify(state.reasons))), throttleNow);
  expect(state.mode).toBe('stop');
  snapshot.products[0].quota.pools.reverse();
  expect(evaluateThrottle(observe(), state.reasons, throttleNow).mode).toBe('stop');
  for (const pool of snapshot.products[0].quota.pools) pool.windows[0].remaining_percent = 8;
  expect(evaluateThrottle(observe(), state.reasons, throttleNow).mode).toBe('narrow');
  expect(evaluateThrottle(observe(), state.reasons, Date.parse(laterReset)).mode).toBe('normal');
});

it('does not establish recovery when a previously low anonymous pool becomes unknown', () => {
  const { windows, observe, initial } = matchingPools(50);
  windows[0].remaining_percent = null;
  const state = evaluateThrottle(observe(), throttleReasonsSchema.parse(JSON.parse(JSON.stringify(initial.reasons))), throttleNow);
  expect(state).toMatchObject({ mode: 'stop', unknown: ['codex/300'], reasons: [{ freshness: 'last_known' }, {}, {}] });
  windows[0].remaining_percent = 50;
  expect(evaluateThrottle(observe(), state.reasons, throttleNow).mode).toBe('normal');
});

it('preserves unknown reset evidence and extends the horizon rather than shortening it', () => {
  const { snapshot, observe, initial } = matchingPools(6);
  const previous = initial.reasons;
  snapshot.products[0].quota.pools.pop();
  expect(evaluateThrottle(observe(), previous, throttleNow).reasons[0].reset).toBe(laterReset);
  snapshot.products[0].quota.pools[0].windows[0].resets_at = null;
  const state = evaluateThrottle(observe(), previous, throttleNow);
  expect(state.reasons[0].reset).toBeNull();
  snapshot.products[0].quota.pools[0].windows[0].resets_at = throttleReset;
  expect(evaluateThrottle(observe(), state.reasons, throttleNow).reasons[0].reset).toBeNull();
});

it('can enter stop from proven low partial data without claiming the missing pool recovered', () => {
  const { snapshot } = matchingPools(50);
  snapshot.products[0].quota.pools[1].windows[0].remaining_percent = null;
  const buckets = throttleBuckets(throttlePolicy(), snapshot, 100, throttleNow);
  expect(evaluateThrottle(buckets, [], throttleNow)).toMatchObject({ mode: 'stop', unknown: ['codex/300'] });
});
