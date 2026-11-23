import { throttleReasonsSchema } from '../../src/config/throttle-schema.js';
import { expect, it } from 'vitest';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { throttleBucket, throttleNow, throttleReset } from '../fixtures/throttle-fixture.js';

it('enters strictly below arbitrary levels, composes narrow caps and makes stop dominant', () => {
  const evaluate = (remaining: number) => evaluateThrottle([throttleBucket(remaining)], [], throttleNow);
  expect(evaluate(20)).toMatchObject({ mode: 'normal', reasons: [] });
  expect(evaluate(19)).toMatchObject({ mode: 'narrow', maxImplementers: 2 });
  expect(evaluate(9)).toMatchObject({ mode: 'narrow', maxImplementers: 1 });
  expect(evaluate(4)).toMatchObject({ mode: 'stop', maxImplementers: 1 });
  expect(evaluate(4).reasons).toHaveLength(3);
});

it('retains hysteresis across restarts and recovers stop to narrow before normal', () => {
  let reasons = evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons;
  const evaluate = (remaining: number) => {
    const status = evaluateThrottle([throttleBucket(remaining)], throttleReasonsSchema.parse(JSON.parse(JSON.stringify(reasons))), throttleNow);
    reasons = status.reasons;
    return status;
  };
  expect(evaluate(7).mode).toBe('stop');
  expect(evaluate(8)).toMatchObject({ mode: 'narrow', maxImplementers: 1 });
  expect(evaluate(15)).toMatchObject({ mode: 'narrow', maxImplementers: 2 });
  expect(evaluate(24).mode).toBe('narrow');
  expect(evaluate(25).mode).toBe('normal');
});

it('expires old restrictions at reset without interpreting old/unknown observations as recovery', () => {
  const bucket = throttleBucket(4);
  const previous = evaluateThrottle([bucket], [], throttleNow).reasons;
  bucket.fresh = false;
  expect(evaluateThrottle([bucket], [], throttleNow)).toMatchObject({ mode: 'normal', unknown: ['codex/300'] });
  expect(evaluateThrottle([bucket], previous, throttleNow)).toMatchObject({ mode: 'stop', reasons: [{ freshness: 'last_known' }, {}, {}] });
  expect(evaluateThrottle([bucket], previous, Date.parse(throttleReset))).toMatchObject({ mode: 'normal', reasons: [] });
  bucket.fresh = true;
  expect(evaluateThrottle([bucket], [], Date.parse(throttleReset)).mode).toBe('normal');
});

it('keeps restrictions until recovery or an established reset, not a changed selected pool', () => {
  const bucket = { ...throttleBucket(4), reset: null };
  const previous = evaluateThrottle([bucket], [], throttleNow).reasons;
  expect(evaluateThrottle([{ ...bucket, remaining: null }], previous, throttleNow).mode).toBe('stop');
  expect(evaluateThrottle([{ ...bucket, remaining: 25 }], previous, throttleNow).mode).toBe('normal');
  const reset = '2026-11-14T01:00:00Z';
  expect(evaluateThrottle([{ ...bucket, remaining: 21, reset }], previous, throttleNow).mode).toBe('narrow');
  const known = evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons;
  expect(evaluateThrottle([{ ...bucket, remaining: 21, reset }], known, throttleNow).mode).toBe('narrow');
  expect(evaluateThrottle([{ ...bucket, remaining: 21, reset }], known, Date.parse(throttleReset)).mode).toBe('normal');
  expect(evaluateThrottle([{ ...bucket, remaining: 7 }], known, throttleNow).reasons[0].reset).toBeNull();
});

it('spendCredits preserves visibility while other buckets can still stop the factory', () => {
  const bucket = { ...throttleBucket(4), visibilityOnly: true };
  expect(evaluateThrottle([bucket], [], throttleNow)).toMatchObject({ mode: 'normal', maxImplementers: null, reasons: [{ visibilityOnly: true }, {}, {}] });
  const other = { ...throttleBucket(3), key: 'github/graphql' };
  expect(evaluateThrottle([bucket, other], [], throttleNow).mode).toBe('stop');
  const previous = evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons;
  expect(evaluateThrottle([{ ...bucket, fresh: false }], previous, throttleNow).mode).toBe('normal');
});

it('does not inherit another known binding but retains restrictions while identity is unavailable', () => {
  const bucket = { ...throttleBucket(4), binding: 'first' };
  const previous = evaluateThrottle([bucket], [], throttleNow).reasons;
  expect(evaluateThrottle([{ ...bucket, binding: 'second', remaining: 24 }], previous, throttleNow).mode).toBe('normal');
  expect(evaluateThrottle([{ ...throttleBucket(24) }], previous, throttleNow)).toMatchObject({ mode: 'narrow', reasons: [{ binding: 'first' }] });
});

it('cannot clear a newer restriction with an older concurrent observation', () => {
  const current = { ...throttleBucket(4), observedAt: new Date(throttleNow + 1000).toISOString() };
  const previous = evaluateThrottle([current], [], throttleNow + 1000).reasons;
  expect(evaluateThrottle([throttleBucket(50)], previous, throttleNow + 1000).mode).toBe('stop');
  expect(evaluateThrottle([{ ...current, remaining: 50 }], previous, throttleNow + 1000).mode).toBe('normal');
  const unknownTime = previous.map(reason => ({ ...reason, observedAt: null }));
  expect(evaluateThrottle([throttleBucket(50)], unknownTime, throttleNow).mode).toBe('normal');
  expect(evaluateThrottle([{ ...throttleBucket(50), observedAt: null }], previous, throttleNow).mode).toBe('normal');
});
