import { config, execute, external, observed } from '../fixtures/capacity-command-fixture.js';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';

it.each(['ETIMEDOUT', 'ENOBUFS', 'ENOENT'])('bounds source failures and retries repeated %s', async (code) => {
  execute.mockReturnValue({ status: null, stdout: '', stderr: 'PRIVATE_SECRET', error: Object.assign(new Error('PRIVATE_SECRET'), { code }), pid: 1, output: [], signal: null });
  const result = await capacity.capacitySnapshot(config);
  expect(result.reason).toBe(({ ETIMEDOUT: 'timeout', ENOBUFS: 'output_limit', ENOENT: 'command_failed' })[code]);
  expect(result.status).toBe('unknown');
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect((await capacity.capacitySnapshot(config)).cached).toBe(false);
  expect(execute).toHaveBeenCalledTimes(2);
});

it('treats unsuccessful or malformed commands as unknown without exposing output', async () => {
  execute.mockImplementationOnce(() => { throw new Error('PRIVATE'); });
  expect((await capacity.capacitySnapshot(config)).reason).toBe('command_failed');
  expect(existsSync(config.capacitySource!.cacheFile)).toBe(false);
  const failures = [
    { status: 2, stdout: 'PRIVATE', reason: 'command_failed' },
    { status: 0, stdout: '{PRIVATE', reason: 'malformed' },
    ...[{}, { ...external(), local_cli: [] }, { ...external(), local_cli: [...external().local_cli, ...external().local_cli] }]
      .map(document => ({ status: 0, stdout: JSON.stringify(document), reason: 'malformed' })),
  ];
  for (const { status, stdout, reason } of failures) {
    execute.mockReturnValue({ status, stdout, stderr: 'PRIVATE', pid: 1, output: [], signal: null });
    const result = await capacity.capacitySnapshot(config);
    expect(result.reason).toBe(reason);
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
    expect(existsSync(config.capacitySource!.cacheFile)).toBe(false);
  }
});

it('recollects malformed output and ignores previously cached failures', async () => {
  await capacity.capacitySnapshot(config);
  const path = config.capacitySource!.cacheFile;
  const cache = JSON.parse(readFileSync(path, 'utf8'));
  cache.snapshot.status = 'unknown';
  cache.snapshot.reason = 'malformed';
  writeFileSync(path, JSON.stringify(cache));
  execute.mockReturnValueOnce({ status: 0, stdout: 'make: Entering directory PRIVATE', stderr: '', pid: 1, output: [], signal: null });
  expect(await capacity.capacitySnapshot(config)).toMatchObject({ reason: 'malformed', cached: false, detail: 'Capacity source returned invalid JSON' });
  expect(readFileSync(path, 'utf8')).toBe(JSON.stringify(cache));
  expect(await capacity.capacitySnapshot(config)).toMatchObject({ status: 'available', cached: false });
  expect(execute).toHaveBeenCalledTimes(3);
  rmSync(path);
  execute.mockReturnValueOnce({ status: 0, stdout: '{}', stderr: '', pid: 1, output: [], signal: null });
  expect((await capacity.capacitySnapshot(config)).detail).toBe('Capacity source JSON does not match the expected schema');
  expect(existsSync(path)).toBe(false);
  expect((await capacity.capacitySnapshot(config)).status).toBe('available');
  expect(execute).toHaveBeenCalledTimes(5);
});

it('keeps stale, future, absent and last-known observations unknown', async () => {
  const raw = external();
  raw.local_cli[0].quota.freshness = 'last_known';
  raw.local_cli[0].quota.reason = 'rate_limit_backoff' as never;
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  expect((await capacity.capacitySnapshot(config)).products[0].quota).toMatchObject({ status: 'unknown', reason: 'rate_limit_backoff' });
  for (const delta of [301000, -1000]) {
    rmSync(config.capacitySource!.cacheFile, { force: true });
    vi.mocked(Date.now).mockReturnValue(Date.parse(observed) + delta);
    expect(await capacity.capacitySnapshot(config)).toMatchObject({ status: 'unknown', reason: 'stale', products: [{ quota: { status: 'unknown' } }] });
  }
  vi.mocked(Date.now).mockReturnValue(Date.parse(observed));
  raw.local_cli[0].quota.observed_at = null as never;
  raw.local_cli[0].quota.source = 'PRIVATE_SOURCE';
  delete (raw.local_cli[0].quota as { freshness?: string }).freshness;
  execute.mockReturnValue({ status: 0, stdout: JSON.stringify(raw), stderr: '', pid: 1, output: [], signal: null });
  expect((await capacity.capacitySnapshot(config)).products[0].quota).toMatchObject({ status: 'unknown', source: null, freshness: 'last_known', age_seconds: null });
});
