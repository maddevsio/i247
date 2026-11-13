import { config, directory, execute, external, observed } from '../fixtures/capacity-command-fixture.js';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';

it.each([
  ['snapshot', 300000], ['snapshot', 300001], ['provider', 300000], ['provider', 300001],
] as const)('compares raw milliseconds at the %s freshness boundary %i', async (level, milliseconds) => {
  const raw = external();
  const timestamp = new Date(Date.parse(observed) - milliseconds).toISOString();
  if (level === 'snapshot') raw.generated_at = timestamp;
  else raw.local_cli[0].quota.observed_at = timestamp;
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  const result = await capacity.capacitySnapshot(config);
  expect(result.status).toBe(level === 'snapshot' && milliseconds > 300000 ? 'unknown' : 'available');
  expect(result.products[0].quota.status).toBe(milliseconds > 300000 ? 'unknown' : 'available');
  if (level === 'provider') expect(result.products[0].quota.age_seconds).toBe(300);
  expect((await capacity.capacitySnapshot(config)).products[0].quota.status).toBe(result.products[0].quota.status);
});

it('ages each provider independently and expires elapsed quota windows', async () => {
  const raw = external();
  for (const observedAt of ['2026-11-10T11:54:00Z', '2026-11-10T12:01:00Z']) {
    raw.local_cli[0].quota.observed_at = observedAt;
    execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
    expect((await capacity.capacitySnapshot(config)).products[0].quota.status).toBe('unknown');
    rmSync(config.capacitySource!.cacheFile);
  }
  raw.local_cli[0].quota.observed_at = observed;
  const windows = raw.local_cli[0].quota.pools[0].windows;
  windows[0].resets_at = observed;
  windows.push({ ...windows[0], resets_at: null as never });
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  const quota = (await capacity.capacitySnapshot(config)).products[0].quota;
  expect(quota.pools[0].windows[0]).toMatchObject({ state: 'expired_window', remaining_percent: null, used_percent: null });
  expect(quota.pools[0].windows[1].state).toBe('open');
});

it('preserves unavailable source status without inventing observations', async () => {
  const raw = external();
  raw.local_cli[0].quota.status = 'unavailable';
  raw.local_cli[0].quota.observed_at = null as never;
  raw.local_cli[0].quota.pools = [];
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  expect((await capacity.capacitySnapshot(config)).products[0].quota).toMatchObject({ status: 'unavailable', observed_at: null, age_seconds: null, pools: [] });
  rmSync(config.capacitySource!.cacheFile);
  raw.local_cli[0].quota.observed_at = '2026-11-10T11:54:59.999Z';
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  expect((await capacity.capacitySnapshot(config)).products[0].quota.freshness).toBe('last_known');
});

it('recomputes cached freshness and refuses foreign, future, corrupt or unwritable caches', async () => {
  const initial = await capacity.capacitySnapshot(config);
  const path = config.capacitySource!.cacheFile;
  const cache = JSON.parse(readFileSync(path, 'utf8'));
  initial.products[0].quota.observed_at = '2026-11-10T11:55:00Z';
  writeFileSync(path, JSON.stringify({ ...cache, snapshot: initial }));
  vi.mocked(Date.now).mockReturnValue(Date.parse(observed) + 1000);
  expect((await capacity.capacitySnapshot(config)).products[0].quota.status).toBe('unknown');
  for (const change of [{ key: 'other' }, { stored_at: Date.parse(observed) + 50000 }]) {
    writeFileSync(path, JSON.stringify({ ...cache, ...change }));
    expect((await capacity.capacitySnapshot(config)).cached).toBe(false);
  }
  writeFileSync(path, 'bad JSON');
  expect((await capacity.capacitySnapshot(config)).cached).toBe(false);
  config.capacitySource!.cacheFile = join(directory, 'blocked', 'cache');
  writeFileSync(join(directory, 'blocked'), 'not a directory');
  expect((await capacity.capacitySnapshot(config)).status).toBe('available');
});
