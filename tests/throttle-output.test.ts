import { expect, it } from 'vitest';
import { evaluateThrottle } from '../src/throttle-evaluate.js';
import { throttleLines } from '../src/throttle-output.js';
import { throttleBucket, throttleNow, throttleReset } from './throttle-fixture.js';

it('renders common state with every cause, reset and provider visibility override', () => {
  expect(throttleLines(undefined)).toEqual([]);
  expect(throttleLines(evaluateThrottle([], [], throttleNow))).toEqual([]);
  const bucket = throttleBucket(4);
  const lines = throttleLines(evaluateThrottle([bucket], [], throttleNow));
  expect(lines[0]).toContain('narrow (implementers <= 2)');
  expect(lines[2]).toContain(`stop, until ${throttleReset}`);
  bucket.visibilityOnly = true;
  bucket.reset = null;
  expect(throttleLines(evaluateThrottle([bucket], [], throttleNow))[2]).toContain('visibility-only: codex/300 4% < 5% (fresh), stop, until unknown; spendCredits=true, no provider throttle');
  bucket.fresh = false;
  const status = evaluateThrottle([bucket], [], throttleNow);
  status.reasons = [{ ...evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons[0], remaining: null }];
  expect(throttleLines(status)).toEqual([expect.stringContaining('unknown%'), 'throttle quota unknown: codex/300']);
});
