import { expect, it } from 'vitest';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { throttleBuckets } from '../../src/throttle/throttle-observation.js';
import { throttleSchema } from '../../src/config/throttle-schema.js';
import { throttleBucket, throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';

it.each([['reset', 'credits', 'narrow'], ['credits', 'reset', 'narrow']] as const)('uses strict remedy order %j', (...order) => {
  const bucket = throttleBucket();
  bucket.remedy = { order, resets: 2, keep: 1, usable: true, credits: true };
  const evaluate = () => evaluateThrottle([bucket], [], throttleNow).reasons[0];
  expect(evaluate()).toMatchObject({ strategy: order[0] === 'reset' ? 'reset' : 'notify', cap: null, selectedRemedy: order[0], visibilityOnly: order[0] === 'credits', bankedResets: 2 });
  bucket.remedy.credits = false;
  expect(evaluate().strategy).toBe('reset');
  for (const resets of [null, 0, 1]) {
    bucket.remedy.resets = resets;
    expect(evaluate()).toMatchObject({ strategy: 'narrow', visibilityOnly: false });
  }
  bucket.remedy.resets = 3; bucket.remedy.usable = false;
  expect(evaluate().strategy).toBe('narrow');
  bucket.remedy.order = ['stop']; expect(evaluate().strategy).toBe('stop');
  bucket.remedy.order = ['credits']; expect(evaluate().strategy).toBe('narrow');
});

it('plans only from usable, fresh, known reset and credit data; preserves legacy credits', () => {
  const policy = throttlePolicy();
  const provider = policy.providers.codex!;
  provider.onThreshold = ['credits', 'reset', 'narrow'];
  const snapshot = throttleSnapshot();
  const quota = snapshot.products[0].quota;
  const observe = () => throttleBuckets(policy, snapshot, 100, throttleNow)[0];
  expect(observe().remedy).toMatchObject({ resets: null, credits: false, keep: 1 });
  quota.resets = { available_count: 3, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 0 };
  expect(observe().remedy?.credits).toBe(false);
  quota.pools[0].credits.balance = 1;
  expect(observe().remedy?.credits).toBe(true);
  quota.ordinary_usage_allowed = false; expect(observe().remedy?.credits).toBe(true);
  quota.ordinary_usage_allowed = true;
  quota.pools[0].credits.balance = null;
  expect(observe().remedy?.credits).toBe(true);
  quota.pools[0].credits.has_credits = false;
  quota.pools[0].credits.unlimited = true;
  expect(observe().remedy?.credits).toBe(true);
  quota.freshness = 'last_known'; expect(observe().remedy).toMatchObject({ usable: false, credits: false });
  provider.windows[0].onThreshold = ['reset', 'stop']; provider.windows[0].keepResets = 4;
  expect(observe().remedy).toMatchObject({ order: ['reset', 'stop'], keep: 4 });
  snapshot.products = []; expect(observe().remedy).toMatchObject({ resets: null, credits: false });
  delete provider.onThreshold; delete provider.windows[0].onThreshold; provider.spendCredits = true;
  expect(observe().visibilityOnly).toBe(true);
  policy.providers.claude = provider; expect(throttleBuckets(policy, snapshot, 100, throttleNow)[1].remedy).toBeUndefined();
});

it('requires ordered unique remedies, reserves and optional terminal strategies', () => {
  const provider = throttlePolicy().providers.codex!;
  const parse = (fields: object) => throttleSchema.parse({ providers: { codex: { ...provider, ...fields } } });
  for (const fields of [{ onThreshold: [] }, { onThreshold: ['credits', 'credits'] }, { onThreshold: ['narrow', 'reset'] },
    { keepResets: -1 }, { maxPerWindow: 0 }]) expect(() => parse(fields)).toThrow();
  expect(parse({ onThreshold: ['credits'], keepResets: 0, maxPerWindow: 2 }).providers.codex).toMatchObject({ keepResets: 0 });
});

it('only caps admission when an explicit narrow remedy replaces a stop level', () => {
  const bucket = throttleBucket(1);
  bucket.remedy = { order: ['reset', 'narrow'], resets: 3, keep: 1, usable: true, credits: false };
  const planned = evaluateThrottle([bucket], [], throttleNow);
  expect(planned).toMatchObject({ mode: 'normal', maxImplementers: null });
  expect(planned.reasons.at(-1)).toMatchObject({ rule: 'empty', strategy: 'reset', cap: null });
  bucket.remedy.resets = 1;
  expect(evaluateThrottle([bucket], [], throttleNow).reasons.at(-1)).toMatchObject({ strategy: 'narrow', cap: 1 });
});

it('selects credits before reset despite legacy false and exhausted ordinary usage', () => {
  const policy = throttlePolicy();
  const provider = policy.providers.codex!;
  provider.onThreshold = ['credits', 'reset', 'narrow'];
  expect(provider.spendCredits).toBe(false);
  const snapshot = throttleSnapshot(0);
  const quota = snapshot.products[0].quota;
  quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 3, expires_at: [] };
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35900 };
  const status = evaluateThrottle(throttleBuckets(policy, snapshot, 100, throttleNow), [], throttleNow);
  expect(status.mode).toBe('normal');
  expect(status.reasons).toHaveLength(3);
  for (const reason of status.reasons) {
    expect(reason).toMatchObject({ selectedRemedy: 'credits', skippedRemedies: [], visibilityOnly: true });
    expect(reason.strategy).not.toBe('reset');
  }
});
