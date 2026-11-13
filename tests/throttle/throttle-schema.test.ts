import { expect, it } from 'vitest';
import { throttleSchema } from '../../src/throttle/throttle-schema.js';
import { throttlePolicy } from '../fixtures/throttle-fixture.js';

it('has no built-in levels, defaults spendCredits false and accepts explicitly configured buckets', () => {
  expect(throttleSchema.parse({})).toEqual({ providers: {}, github: {} });
  expect(throttlePolicy().providers.codex!.spendCredits).toBe(false);
  const thresholds = throttlePolicy().providers.codex!.windows[0].thresholds;
  expect(throttleSchema.parse({ github: { core: { thresholds }, graphql: { thresholds } } }).github.core).toEqual({ thresholds });
});

it('rejects invalid, duplicate, non-descending and unsupported policies before admission', () => {
  const base = throttlePolicy().providers.codex!.windows[0].thresholds[0];
  const parse = (thresholds: unknown[]) => throttleSchema.parse({ providers: { codex: { windows: [{ windowMinutes: 300, thresholds }] } } });
  for (const invalid of [{ ...base, recoverPercent: 20 }, { ...base, maxImplementers: undefined },
    { ...base, strategy: 'stop' }, { ...base, strategy: 'notify' }, { ...base, belowPercent: -1 },
    { ...base, recoverPercent: 101 }, { ...base, maxImplementers: 0 }]) expect(() => parse([invalid])).toThrow();
  expect(() => parse([base, base])).toThrow('unique');
  expect(() => parse([{ ...base, id: 'a' }, { ...base, id: 'b', belowPercent: 21 }])).toThrow('descend');
  const window = throttlePolicy().providers.codex!.windows[0];
  expect(() => throttleSchema.parse({ providers: { codex: { windows: [window, window] } } })).toThrow('unique');
  expect(() => throttleSchema.parse({ providers: { invented: { windows: [window] } } })).toThrow();
});
