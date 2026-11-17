import { afterEach, beforeEach, expect, it } from 'vitest';
import { projectedThrottle } from '../../src/throttle/throttle-runtime.js';
import { throttleScenario, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let scenario: ReturnType<typeof throttleScenario>;
beforeEach(() => { scenario = throttleScenario(0); });
afterEach(() => { scenario.close(); });

function exhausted() {
  const snapshot = throttleSnapshot(0);
  const quota = snapshot.products[0].quota;
  quota.ordinary_usage_allowed = false;
  quota.resets = { available_count: 3, expires_at: [] };
  return { snapshot, quota };
}

it('projects configured credit continuation from fresh facts without a prepared observation', () => {
  const config = scenario.config;
  config.capacity.throttle!.providers.codex!.onThreshold = ['credits', 'reset'];
  const { snapshot, quota } = exhausted();
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35921.130636 };
  expect(projectedThrottle(config, snapshot)?.reasons[0]).toMatchObject({
    selectedRemedy: 'credits', freshness: 'fresh', bankedResets: 3,
  });
});

it('keeps missing credits and stale facts from claiming continuation', () => {
  const config = scenario.config;
  config.capacity.throttle!.providers.codex!.onThreshold = ['credits', 'reset'];
  const { snapshot, quota } = exhausted();
  quota.pools[0].credits = { has_credits: false, unlimited: false };
  expect(projectedThrottle(config, snapshot)?.reasons.every(reason => reason.selectedRemedy !== 'credits')).toBe(true);
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 1 };
  quota.freshness = 'last_known';
  expect(projectedThrottle(config, snapshot)?.reasons).toEqual([]);
});

it('leaves projects without configured policy unprojected', () => {
  const { snapshot } = exhausted();
  expect(projectedThrottle(scenario.config, snapshot)?.mode).toBe('stop');
  delete scenario.config.capacity.throttle;
  expect(projectedThrottle(scenario.config, snapshot)).toBeUndefined();
});
