import { expect, it } from 'vitest';
import { prepareReset } from '../../src/capacity/capacity-reset-plan.js';
import { resetConfig } from '../fixtures/reset-fixture.js';
import type { ResetLedger } from '../../src/capacity/capacity-reset-store.js';
import { throttleNow, throttleReset, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { vi } from 'vitest';

it('rejects stale, future, unknown, partial and exhausted reserve data before intent', () => {
  const config = resetConfig();
  const quota = throttleSnapshot(1).products[0].quota;
  quota.resets = { available_count: 3, expires_at: [] };
  const clock = vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  try {
    for (const fields of [{ freshness: 'last_known' }, { status: 'unknown' }, { observed_at: null },
      { observed_at: new Date(throttleNow + 1).toISOString() }, { observed_at: new Date(throttleNow - 99999999).toISOString() }]) {
      const ledger: ResetLedger = { version: 1, attempts: [] };
      expect(() => prepareReset(config, 'example', 'codex', 'id', { ...quota, ...fields } as typeof quota, ledger, false)).toThrow('No usable reset');
      expect(ledger.attempts).toEqual([]);
    }
    quota.pools.push({ windows: [{ ...quota.pools[0].windows[0], remaining_percent: null }] });
    expect(() => prepareReset(config, 'example', 'codex', 'id', quota, { version: 1, attempts: [] }, false)).toThrow('No usable reset');
  } finally { clock.mockRestore(); }
});

it('counts per-window budgets, requires recovery for a new crossing, and retains explicit pending keys', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  try {
    const config = resetConfig();
    const provider = config.projects.example.capacity.throttle!.providers.codex!;
    const quota = throttleSnapshot(1).products[0].quota;
    quota.resets = { available_count: 4, expires_at: [] };
    const ledger: ResetLedger = { version: 1, attempts: [] };
    const plan = (retry = false) => prepareReset(config, 'example', 'codex', 'id', quota, ledger, retry);
    const first = plan();
    expect(plan(true).id).toBe(first.id);
    quota.resets.available_count = null;
    expect(() => plan(true)).toThrow('Fresh known quota');
    quota.resets.available_count = 1;
    expect(() => plan(true)).toThrow('reserve');
    quota.resets.available_count = 4; first.state = 'reset';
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
  } finally { clock.mockRestore(); }
});

it('uses a fresh timestamp when a live reader omits optional freshness and age metadata', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  try {
    const config = resetConfig();
    const quota = throttleSnapshot(1).products[0].quota;
    quota.resets = { available_count: 3, expires_at: [] };
    quota.freshness = null; quota.age_seconds = null;
    const ledger: ResetLedger = { version: 1, attempts: [] };
    expect(prepareReset(config, 'example', 'codex', 'id', quota, ledger, false)).toMatchObject({ state: 'pending', remaining: 3 });
    quota.observed_at = new Date(throttleNow - 99999999).toISOString();
    expect(() => prepareReset(config, 'example', 'codex', 'id', quota, ledger, true)).toThrow('Fresh known quota');
  } finally { clock.mockRestore(); }
});
