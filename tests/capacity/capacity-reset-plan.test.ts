import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { prepareReset } from '../../src/capacity/capacity-reset-plan.js';
import { resetConfig } from '../fixtures/reset-fixture.js';
import type { ResetLedger } from '../../src/capacity/capacity-reset-store.js';
import { throttleNow, throttleReset, throttleSnapshot } from '../fixtures/throttle-fixture.js';

let config: ReturnType<typeof resetConfig>;
let quota: ReturnType<typeof throttleSnapshot>['products'][number]['quota'];
beforeEach(() => {
  config = resetConfig(); quota = throttleSnapshot(1).products[0].quota;
  quota.resets = { available_count: 3, expires_at: [] };
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
});
afterEach(() => { vi.restoreAllMocks(); });

it('rejects stale, future, unknown, partial and exhausted reserve data before intent', () => {
  for (const fields of [{ freshness: 'last_known' }, { status: 'unknown' }, { observed_at: null },
    { observed_at: new Date(throttleNow + 1).toISOString() }, { observed_at: new Date(throttleNow - 99999999).toISOString() }]) {
    const ledger: ResetLedger = { version: 1, attempts: [] };
    expect(() => prepareReset(config, 'example', 'codex', 'id', { ...quota, ...fields } as typeof quota, ledger, false)).toThrow('No usable reset');
    expect(ledger.attempts).toEqual([]);
  }
  quota.pools.push({ windows: [{ ...quota.pools[0].windows[0], remaining_percent: null }] });
  expect(() => prepareReset(config, 'example', 'codex', 'id', quota, { version: 1, attempts: [] }, false)).toThrow('No usable reset');
});

it('counts per-window budgets, requires recovery for a new crossing, and retains explicit pending keys', () => {
  const provider = config.projects.example.capacity.throttle!.providers.codex!;
  quota.resets!.available_count = 4;
  const ledger: ResetLedger = { version: 1, attempts: [] };
  const plan = (retry = false) => prepareReset(config, 'example', 'codex', 'id', quota, ledger, retry).attempt;
  const first = plan();
  expect(plan(true).id).toBe(first.id);
  quota.resets!.available_count = null;
  expect(() => plan(true)).toThrow('Fresh known quota');
  quota.resets!.available_count = 1;
  expect(() => plan(true)).toThrow('reserve');
  quota.resets!.available_count = 4; first.state = 'reset';
  expect(() => plan()).toThrow('No usable reset');
  first.recovered = true;
  expect(() => plan()).toThrow('No usable reset');
  provider.maxPerWindow = 2;
  const second = plan(); expect(second.id).not.toBe(first.id);
  second.state = 'reset'; second.recovered = true;
  expect(() => plan()).toThrow('No usable reset');
  provider.windows[0].maxPerWindow = 3;
  expect(plan().id).not.toBe(second.id);
  expect(first.window).toBe('codex/300/' + throttleReset);
});

it('uses a fresh timestamp when a live reader omits optional freshness and age metadata', () => {
  quota.freshness = null; quota.age_seconds = null;
  const ledger: ResetLedger = { version: 1, attempts: [] };
  expect(prepareReset(config, 'example', 'codex', 'id', quota, ledger, false).attempt).toMatchObject({ state: 'pending', remaining: 3 });
  quota.observed_at = new Date(throttleNow - 99999999).toISOString();
  expect(() => prepareReset(config, 'example', 'codex', 'id', quota, ledger, true)).toThrow('Fresh known quota');
});

it('refuses to persist a reset intent while earlier listed credits are available', () => {
  config.projects.example.capacity.throttle!.providers.codex!.onThreshold = ['credits', 'reset', 'narrow'];
  quota.ordinary_usage_allowed = false;
  quota.pools[0].credits = { has_credits: true, unlimited: false, balance: 35900 };
  const ledger: ResetLedger = { version: 1, attempts: [] };
  expect(() => prepareReset(config, 'example', 'codex', 'id', quota, ledger, false)).toThrow('No usable reset');
  expect(ledger.attempts).toEqual([]);
});
