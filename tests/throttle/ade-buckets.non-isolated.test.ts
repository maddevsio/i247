import { expect, it, vi } from 'vitest';
import { configuredThrottleBuckets } from '../../src/throttle/ade-buckets.js';
import { capacityBrief, roleCapacityRestrictions } from '../../src/sensors/capacity-brief.js';
import { evaluateThrottle } from '../../src/throttle/evaluate.js';
import { configuration } from '../fixtures/fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';

it('shares a bucket only among roles using the same scoped quota, with a separate healthy account', () => {
  const config = configuration();
  config.capacity.throttle = throttlePolicy();
  config.profiles.work = { provider: 'work-instance', model: 'shared-model' };
  config.profiles.other = { provider: 'other-instance', model: 'shared-model' };
  config.roles.implementer.profile = 'work';
  config.roles.reviewer.profile = 'work';
  config.roles.coordinator.profile = 'other';
  config.roles.supervisor.profile = 'work';
  const snapshot = throttleSnapshot(1);
  snapshot.source = 'ade';
  snapshot.ade = 't3';
  snapshot.products[0].scope = { host: 'fixture', account: 'work-instance' };
  snapshot.products.push({ ...throttleSnapshot(80).products[0], scope: { host: 'fixture', account: 'other-instance' } });

  const buckets = configuredThrottleBuckets(config, snapshot, throttleNow);
  expect(buckets.map(({ affectedRoles, narrowRoles }) => [affectedRoles, narrowRoles])).toEqual([
    [['supervisor', 'implementer', 'reviewer'], ['implementer']], [['coordinator'], []],
  ]);
  const now = vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  try {
    const capacityRestrictions = roleCapacityRestrictions(config, snapshot);
    expect(capacityBrief({ ...snapshot, capacityRestrictions })).toContain('policy action: stop for supervisor, implementer, reviewer');
  } finally { now.mockRestore(); }
  const low = evaluateThrottle(buckets, [], throttleNow);
  expect(low.reasons.find(reason => reason.strategy === 'stop')?.affectedRoles).toEqual(['supervisor', 'implementer', 'reviewer']);
  snapshot.products[0].quota.status = 'unknown';
  const refreshed = configuredThrottleBuckets(config, snapshot, throttleNow);
  expect(evaluateThrottle(refreshed, low.reasons, throttleNow).reasons).toEqual([]);
});

it('ignores quota without a configured provider policy and leaves unrelated model buckets unknown', () => {
  const config = configuration();
  config.capacity.throttle = throttlePolicy();
  config.profiles.scoped = { provider: 'agy-instance', model: 'gemini-pro' };
  config.roles.implementer.profile = 'scoped';
  const snapshot = throttleSnapshot(0);
  snapshot.source = 'ade';
  snapshot.ade = 't3';
  snapshot.products[0].product = 'antigravity';
  snapshot.products[0].scope = { host: 'fixture', account: 'agy-instance' };
  expect(configuredThrottleBuckets(config, snapshot, throttleNow)[0]).toMatchObject({ binding: 'ade:unmatched', affectedRoles: [] });

  config.capacity.throttle.github.core = { thresholds: config.capacity.throttle.providers.codex!.windows[0].thresholds };
  config.capacity.throttle.providers.antigravity = config.capacity.throttle.providers.codex;
  const [window] = snapshot.products[0].quota.pools[0].windows;
  for (const scope of [{ group: 'unrecognized' }, { group: 'Claude/GPT' }, { model_ids: ['another-model'] }]) {
    snapshot.products[0].quota.pools[0].windows = [{ ...window, ...scope }];
    const policy = evaluateThrottle(configuredThrottleBuckets(config, snapshot, throttleNow), [], throttleNow);
    expect(policy.reasons).toEqual([]);
    expect(policy.unknown).toContain('antigravity/300');
  }
});
