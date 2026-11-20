import { expect, it } from 'vitest';
import { throttleSchema } from '../../src/config/throttle-schema.js';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { renderCapacity } from '../../src/capacity/render-capacity.js';
import { requireThrottle, throttleCapacity, throttleQueueLimit, withThrottle } from '../../src/throttle/throttle-runtime.js';
import { throttleBucket, throttleNow, throttleScenario } from '../fixtures/throttle-fixture.js';

it('defaults a crossed threshold to notice with no cap and retains its recovery boundary', () => {
  const thresholds = [{ id: 'low', belowPercent: 20, recoverPercent: 25 }];
  const policy = throttleSchema.parse({ github: { core: { thresholds } } });
  const bucket = { ...throttleBucket(), levels: policy.github.core!.thresholds };
  const crossed = evaluateThrottle([bucket], [], throttleNow);
  expect(crossed).toMatchObject({ mode: 'normal', maxImplementers: null, reasons: [{ strategy: 'notify', cap: null }] });
  expect(evaluateThrottle([{ ...bucket, remaining: 24 }], crossed.reasons, throttleNow).reasons).toHaveLength(1);
  expect(evaluateThrottle([{ ...bucket, remaining: 25 }], crossed.reasons, throttleNow).reasons).toEqual([]);
  expect(evaluateThrottle([{ ...bucket, fresh: false }], [], throttleNow).unknown).toEqual(['codex/300']);
});

it('uses explicit available remedies in order and falls back to notice or exhaustion stop', () => {
  const bucket = throttleBucket(0);
  bucket.levels = [
    { id: 'low', belowPercent: 20, recoverPercent: 25, strategy: 'notify' },
    { id: 'empty', belowPercent: 1, recoverPercent: 8, strategy: 'stop' },
  ];
  bucket.remedy = { order: ['credits', 'reset'], credits: true, resets: 3, keep: 1, usable: true };
  const evaluate = () => evaluateThrottle([bucket], [], throttleNow);
  expect(evaluate()).toMatchObject({ mode: 'normal', reasons: [{ selectedRemedy: 'credits' }, { selectedRemedy: 'credits' }] });
  bucket.remedy.credits = false;
  expect(evaluate()).toMatchObject({ mode: 'normal', maxImplementers: null, reasons: [{ strategy: 'reset', cap: null }, { strategy: 'reset', cap: null }] });
  bucket.remedy.resets = null;
  expect(evaluate()).toMatchObject({ mode: 'stop', reasons: [{ strategy: 'notify' }, { strategy: 'stop' }] });
  bucket.remaining = 1;
  expect(evaluate().mode).toBe('normal');
  bucket.remedy.order = ['notify'];
  expect(evaluate().reasons[0].selectedRemedy).toBe('notify');
});

it('persists notices across observations without blocking admission or reducing CI lanes', async () => {
  const scenario = throttleScenario(19);
  const provider = scenario.config.capacity.throttle!.providers.codex!;
  provider.windows[0].thresholds = [{ id: 'low', belowPercent: 20, recoverPercent: 25, strategy: 'notify' }];
  try {
    await withThrottle(scenario.config, 'example', async () => {
      expect(requireThrottle(scenario.config, 'example')?.mode).toBe('normal');
      expect(throttleQueueLimit(scenario.config, 'example', 4)).toBe(4);
      const snapshot = await throttleCapacity(scenario.config, 'example');
      expect(renderCapacity(snapshot)).toContain('notice: codex/300 19% < 20%');
      expect(renderCapacity(snapshot)).not.toContain('throttled: codex');
      expect(JSON.parse(JSON.stringify(snapshot))).toHaveProperty('throttling.example.reasons.0', expect.objectContaining({ strategy: 'notify', cap: null }));
    });
    await withThrottle(scenario.config, 'example', () => {
      expect(requireThrottle(scenario.config, 'example')?.reasons).toHaveLength(1);
    });
  } finally { scenario.close(); }
});

it('repairs persisted credits plus stop contradictions without promoting cached credits to fresh permission', () => {
  const bucket = throttleBucket(0);
  bucket.remedy = { order: ['credits', 'stop'], credits: false, resets: null, keep: 1, usable: false };
  const previous = evaluateThrottle([bucket], [], throttleNow).reasons.map(reason => ({ ...reason, selectedRemedy: 'credits' }));
  bucket.fresh = false;
  const retained = evaluateThrottle([bucket], previous, throttleNow);
  expect(retained.mode).toBe('normal');
  expect(retained.reasons.every(reason => reason.freshness === 'last_known' && reason.strategy === 'notify' && reason.cap === null && reason.visibilityOnly)).toBe(true);
  bucket.fresh = true;
  expect(evaluateThrottle([bucket], retained.reasons, throttleNow).mode).toBe('stop');
});
