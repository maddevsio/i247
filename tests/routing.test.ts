import { expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';
import { routingProjection } from '../src/routing.js';
import type { CapacitySnapshot } from '../src/capacity-schema.js';
import { configuration } from './fixture.js';

const observed = '2026-11-10T12:00:00Z';
const candidate = { profile: 'first', provider: 'codex', model: 'explicit-model' } as const;
function setup() {
  const base = configuration();
  base.profiles.first = { provider: 'codex', model: 'explicit-model' };
  base.profiles.second = { provider: 'claude', model: 'other-model' };
  base.roles.implementer.candidates = [candidate, { profile: 'second', provider: 'claude', model: 'other-model' }];
  return base;
}
function snapshot(): CapacitySnapshot {
  return { source: 'command', status: 'available', reason: null, observed_at: observed, freshness: 'fresh', cached: false,
    products: [{ product: 'codex', quota: { status: 'available', reason: null, source: 'codex.app_server.account_rate_limits_read', observed_at: observed,
      ordinary_usage_allowed: false, freshness: 'live', age_seconds: 0, pools: [] } },
    { product: 'claude', quota: { status: 'available', reason: null, source: 'claude.oauth_usage', observed_at: observed,
      ordinary_usage_allowed: true, freshness: 'live', age_seconds: 0, pools: [] } }] };
}
it('preserves configured order and reports explicit fallback evidence without selecting a runtime', () => {
  const result = routingProjection(parseConfig(setup()), snapshot()).implementer;
  expect(result.candidates.map(item => item.disposition)).toEqual(['exhausted', 'available']);
  expect(result.candidates[1]).toMatchObject({ model: 'other-model', evidence: { source: 'claude.oauth_usage', observed_at: observed, freshness: 'live' } });
  expect(result.next).toContain('T3 selects');
  const exhausted = snapshot(); exhausted.products[1].quota.ordinary_usage_allowed = false;
  expect(routingProjection(setup(), exhausted).implementer.next).toContain('Wait');
});
it('distinguishes unavailable, stale and absent observations and gives a wait action', () => {
  const state = snapshot();
  Object.assign(state.products[0].quota, { status: 'unavailable' });
  Object.assign(state.products[1].quota, { freshness: 'last_known' });
  expect(routingProjection(setup(), state).implementer.candidates.map(item => item.disposition)).toEqual(['unavailable', 'stale']);
  state.products[0].quota.age_seconds = 301;
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('stale');
  state.products[0].quota.age_seconds = 0; state.freshness = 'stale';
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('stale');
  state.products = [];
  const missing = routingProjection(setup(), state).implementer.candidates[0];
  expect(missing).toMatchObject({ disposition: 'unknown', evidence: { source: null, observed_at: null, freshness: 'unknown' } });
  state.freshness = 'unknown'; state.source = 'unconnected';
  const result = routingProjection(setup(), state).implementer;
  expect(result.candidates.map(item => item.disposition)).toEqual(['unknown', 'unknown']);
  expect(result.next).toContain('Wait');
  expect(routingProjection(setup(), state).coordinator.candidates).toEqual([]);
});
it('uses fresh window evidence only and never invents quota from missing data', () => {
  const state = snapshot();
  const quota = state.products[0].quota;
  quota.ordinary_usage_allowed = null;
  quota.pools = [{ windows: [{ window_minutes: 60, used_percent: 100, remaining_percent: 0, resets_at: null, state: 'exhausted' }] }];
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('exhausted');
  quota.pools[0].windows[0].state = 'open'; quota.pools[0].windows[0].remaining_percent = 10;
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('unknown');
  quota.ordinary_usage_allowed = true;
  quota.pools[0].windows.push({ ...quota.pools[0].windows[0], remaining_percent: null });
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('unknown');
  quota.pools[0].windows[1].remaining_percent = 20;
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('available');
  quota.pools[0].windows[0].remaining_percent = null;
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('unknown');
  quota.freshness = null;
  expect(routingProjection(setup(), state).implementer.candidates[0].evidence.freshness).toBe('unknown');
  quota.status = 'unknown'; quota.observed_at = null; quota.freshness = 'last_known';
  expect(routingProjection(setup(), state).implementer.candidates[0]).toMatchObject({ disposition: 'unknown', evidence: { observed_at: null, freshness: 'unknown' } });
  quota.status = 'unavailable'; quota.freshness = 'live';
  expect(routingProjection(setup(), state).implementer.candidates[0].disposition).toBe('unknown');
});
it('validates candidate profile identity and rejects malformed selectors', () => {
  const base = setup();
  for (const change of [{ profile: 'missing' }, { provider: 'claude' }, { model: 'different' }, { model: '' }, { provider: 'other' }]) {
    const input = structuredClone(base);
    Object.assign(input.roles.implementer.candidates![0], change);
    expect(() => parseConfig(input)).toThrow();
  }
});
