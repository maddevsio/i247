import { expect, it } from 'vitest';
import { thresholdLine } from '../../src/capacity/snapshot-display.js';
import { observeThrottleDisplay } from '../../src/throttle/display-projection.js';
import { evaluateThrottle, type ThrottleBucket } from '../../src/throttle/evaluate.js';

it('retains a legacy action for its verified role and exact window', () => {
  const now = Date.parse('2026-11-10T12:00:00.000Z');
  const original: ThrottleBucket = {
    key: 'opencode/10080', remaining: 29, reset: null, observedAt: new Date(now).toISOString(),
    fresh: true, visibilityOnly: false, binding: 'verified-window',
    affectedRoles: ['implementer', 'reviewer'], narrowRoles: ['implementer'],
    levels: [{ id: 'entry', belowPercent: 30, recoverPercent: 35, strategy: 'narrow', maxImplementers: 1 }],
  };
  const { reasons } = evaluateThrottle([original], [], now);
  const current = { ...original, fresh: false, displayRoutes: { implementer: 'verified-implementer-route' } };
  expect(observeThrottleDisplay([current], reasons, now)).toMatchObject([
    { affectedRoles: ['implementer'], recovery: 35, freshness: 'last_known', cap: 1 },
  ]);
  const otherWindow = { ...current, key: 'opencode/300' };
  expect(observeThrottleDisplay([otherWindow], reasons, now)).toEqual([]);
  const missing = { ...current, binding: 'unattributable-window', missingReading: true };
  expect(observeThrottleDisplay([missing], reasons, now)).toEqual([]);
  const legacy = { ...reasons[0], strategy: 'stop' as const, cap: null, remaining: null };
  const [retained] = observeThrottleDisplay([current], [legacy], now);
  expect(thresholdLine(retained)).toContain('7d balance unavailable, recovers at 35%');
});
