import { expect, it } from 'vitest';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { throttleLines } from '../../src/throttle/throttle-output.js';
import { throttleBucket, throttleNow, throttleReset } from '../fixtures/throttle-fixture.js';

it('renders common state with every cause, reset and provider visibility override', () => {
  expect(throttleLines(undefined)).toEqual([]);
  expect(throttleLines(evaluateThrottle([], [], throttleNow))).toEqual(['throttle: normal (not throttled)']);
  const bucket = throttleBucket(4);
  const lines = throttleLines(evaluateThrottle([bucket], [], throttleNow));
  expect(lines[0]).toBe('throttle: stop');
  expect(lines[1]).toContain('narrow (implementers <= 2)');
  expect(lines[3]).toContain(`stop, until ${throttleReset}`);
  bucket.visibilityOnly = true;
  bucket.reset = null;
  expect(throttleLines(evaluateThrottle([bucket], [], throttleNow))[3]).toContain('visibility-only: codex/300 4% < 5% (fresh), stop, until unknown; spendCredits=true, no provider throttle');
  bucket.fresh = false;
  const status = evaluateThrottle([bucket], [], throttleNow);
  status.reasons = [{ ...evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons[0], remaining: null }];
  expect(throttleLines(status)).toEqual(['throttle: normal (not throttled)', expect.stringContaining('unknown%'), 'throttle quota unknown: codex/300']);
});

it('shows the effective mode independently of unknown quotas and visibility-only crossed levels', () => {
  const normal = evaluateThrottle([], [], throttleNow);
  normal.unknown = ['codex/300'];
  expect(throttleLines(normal)).toEqual(['throttle: normal (not throttled)', 'throttle quota unknown: codex/300']);
  expect(throttleLines(evaluateThrottle([throttleBucket(19)], [], throttleNow))[0]).toBe('throttle: narrow');
  const visibility = evaluateThrottle([{ ...throttleBucket(4), visibilityOnly: true }], [], throttleNow);
  expect(throttleLines(visibility)[0]).toBe('throttle: normal (not throttled)');
});
