import type * as capacityTypes from '../../src/capacity/capacity-schema.js';
import { throttleSchema } from '../../src/throttle/throttle-schema.js';
import type * as evaluation from '../../src/throttle/throttle-evaluate.js';
import { configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import * as capacity from '../../src/capacity/capacity.js';
import { vi } from 'vitest';

export const throttleNow = Date.parse('2026-11-13T00:00:00Z');
export const throttleReset = '2026-11-13T01:00:00Z';
export function throttlePolicy() {
  return throttleSchema.parse({ providers: { codex: { windows: [{ windowMinutes: 300, thresholds: [
    { id: 'low', belowPercent: 20, recoverPercent: 25, strategy: 'narrow', maxImplementers: 2 },
    { id: 'lower', belowPercent: 10, recoverPercent: 15, strategy: 'narrow', maxImplementers: 1 },
    { id: 'empty', belowPercent: 5, recoverPercent: 8, strategy: 'stop' },
  ] }] } } });
}
export function throttleBucket(remaining = 19): evaluation.ThrottleBucket {
  return { key: 'codex/300', remaining, reset: throttleReset, observedAt: new Date(throttleNow).toISOString(),
    fresh: true, visibilityOnly: false, levels: throttlePolicy().providers.codex!.windows[0].thresholds };
}
export function throttleSnapshot(remaining = 19): capacityTypes.CapacitySnapshot {
  return { source: 'builtin', status: 'available', reason: null, observed_at: new Date(throttleNow).toISOString(), freshness: 'fresh', cached: false,
    products: [{ product: 'codex', quota: { status: 'available', reason: null, source: 'codex.app_server.account_rate_limits_read',
      observed_at: new Date(throttleNow).toISOString(), ordinary_usage_allowed: true, freshness: 'live', age_seconds: 0,
      pools: [{ windows: [{ window_minutes: 300, remaining_percent: remaining, used_percent: 100 - remaining, resets_at: throttleReset, state: 'open' }] }] } }] };
}

export function throttleScenario(remaining = 9, github = false) {
  const sandbox = temporaryDirectory('throttle-scenario-');
  vi.stubEnv('XDG_CACHE_HOME', sandbox.path);
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  const config = configuration(); config.projects.example.capacity.throttle = throttlePolicy();
  const snapshot = throttleSnapshot(remaining);
  if (github) {
    config.projects.example.capacity.throttle.github.core = { thresholds: config.projects.example.capacity.throttle.providers.codex!.windows[0].thresholds };
    snapshot.github = { remaining, limit: 100, resets_at: throttleReset };
  }
  const collect = vi.spyOn(capacity, 'capacitySnapshot').mockResolvedValue(snapshot);
  return { config, collect, directory: sandbox.path, close: () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); sandbox.remove(); } };
}
