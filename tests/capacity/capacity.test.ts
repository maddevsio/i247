import { config, directory, execute, observed, external } from '../fixtures/capacity-command-fixture.js';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';
import * as githubProcess from '../../src/github/github-process.js';
import * as graphql from '../../src/github/github-graphql.js';

{
  it('uses the builtin collector when no external source is configured', async () => {
    delete config.capacitySource;
    const snapshot = { source: 'builtin', status: 'unknown', reason: null, observed_at: null, freshness: 'unknown', cached: false, products: [] } as const;
    const builtin = vi.spyOn(await import('../../src/capacity/capacity-native.js'), 'builtinCapacity').mockResolvedValue({ ...snapshot, products: [] });
    expect(await capacity.capacitySnapshot(config)).toEqual({ ...snapshot, github: null, githubGraphql: null });
    expect(builtin).toHaveBeenLastCalledWith(3600000);
    config.policy.capacityHistoryMs = 7;
    await capacity.capacitySnapshot(config, 'example');
    expect(builtin).toHaveBeenLastCalledWith(7);
  });

  it('includes live GitHub core quota alongside external observations without caching it', async () => {
    vi.mocked(githubProcess.githubCore).mockReturnValue({ remaining: 123, limit: 5000, resets_at: '2026-11-10T14:33:00Z' });
    expect((await capacity.capacitySnapshot(config)).github).toEqual({ remaining: 123, limit: 5000, resets_at: '2026-11-10T14:33:00Z', reserve: 1000, status: 'low' });
    vi.mocked(graphql.githubGraphqlQuota).mockReturnValue({ remaining: 4321, limit: 5000, resets_at: '2026-11-10T14:33:00Z' });
    expect((await capacity.capacitySnapshot(config)).githubGraphql).toEqual({ remaining: 4321, limit: 5000, resets_at: '2026-11-10T14:33:00Z', reserve: 1500, status: 'available' });
    Object.assign(config, { ...config, capacity: { github: { reserve: 2000, graphqlReserve: 1500 } } });
    expect((await capacity.capacitySnapshot(config)).github).toMatchObject({ reserve: 2000, status: 'low' });
    config.capacity.github.reserve = 0;
    config.capacity.github.reserve = 123;
    expect((await capacity.capacitySnapshot(config)).github).toMatchObject({ reserve: 123, status: 'available' });
    vi.mocked(githubProcess.githubCore).mockReturnValue(null);
    expect(await capacity.capacitySnapshot(config)).toMatchObject({ cached: true, github: null });
    expect(capacity.capacityCacheSchema.parse(JSON.parse(readFileSync(config.capacitySource!.cacheFile, 'utf8'))).snapshot).not.toHaveProperty('github');
  });

  it('applies selected configuration reuse/freshness timings and rejects unknown projects before I/O', async () => {
    config.policy.capacityReuseMs = 10;
    config.policy.capacityFreshMs = 20;
    await capacity.capacitySnapshot(config);
    vi.mocked(Date.now).mockReturnValue(Date.parse(observed) + 10);
    expect((await capacity.capacitySnapshot(config)).cached).toBe(false);
    config.policy.capacityReuseMs = 50;
    config.policy.capacityFreshMs = 5;
    expect(await capacity.capacitySnapshot(config, 'example')).toMatchObject({ cached: true, status: 'unknown', reason: 'stale' });
    expect(await capacity.capacitySnapshot(config)).toMatchObject({ cached: true, status: 'unknown', reason: 'stale' });
    const independent = structuredClone(config); independent.policy.capacityFreshMs = 20;
    expect(await capacity.capacitySnapshot(independent)).toMatchObject({ cached: true, status: 'available' });
    await expect(capacity.capacitySnapshot(config, 'missing')).rejects.toThrow('Unknown project');
  });

  it('projects only safe observed quota fields and reuses one fresh snapshot across calls', async () => {
    const result = await capacity.capacitySnapshot(config);
    expect(result).toMatchObject({ source: 'command', status: 'available', freshness: 'fresh', cached: false,
      products: [{ product: 'codex', quota: { status: 'available', age_seconds: 0, pools: [{ windows: [{ remaining_percent: 70 }] }] } }] });
    expect(execute).toHaveBeenCalledWith('capacity-command', ['--json'], expect.objectContaining({ timeout: 30000, maxBuffer: 65536, cwd: directory }));
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
    expect(readFileSync(config.capacitySource!.cacheFile, 'utf8')).not.toContain('PRIVATE');
    expect((await capacity.capacitySnapshot(config)).cached).toBe(true);
    expect(execute).toHaveBeenCalledOnce();
    vi.mocked(Date.now).mockReturnValue(Date.parse(observed) + 60000);
    expect((await capacity.capacitySnapshot(config)).cached).toBe(false);
    expect(execute).toHaveBeenCalledTimes(2);
  });
}

{
  it('enforces the real subprocess output limit without returning emitted secrets', async () => {
    execute.mockRestore();
    config.capacitySource!.command = [process.execPath, '-e', "process.stdout.write('PRIVATE'.repeat(20000))"];
    const result = await capacity.capacitySnapshot(config);
    expect(result).toMatchObject({ status: 'unknown', reason: 'output_limit', products: [] });
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
  });

  it('executes a real bounded capacity source without invoking a compiler', async () => {
    execute.mockRestore();
    const path = join(directory, 'command.cjs');
    const value = external();
    vi.mocked(Date.now).mockRestore();
    for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) vi.stubEnv(key, 'inherited-make-value');
    vi.stubEnv('CAPACITY_ENV_TEST', 'preserved');
    writeFileSync(path, `if (['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL'].some(key => key in process.env) || process.env.CAPACITY_ENV_TEST !== 'preserved') process.exit(2); const value=${JSON.stringify(value)}; value.generated_at=new Date().toISOString(); value.local_cli[0].quota.observed_at=value.generated_at; process.stdout.write(JSON.stringify(value));`);
    config.capacitySource!.command = [process.execPath, path];
    expect(await capacity.capacitySnapshot(config)).toMatchObject({ source: 'command', status: 'available', freshness: 'fresh' });
  }, 15000);
}

{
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
    const cache = capacity.capacityCacheSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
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
}

{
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
    const cache = capacity.capacityCacheSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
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
}

it.each(['codex', 'claude', 't3'])('resolves a bare %s capacity source under minimal PATH', async name => {
  execute.mockRestore();
  vi.stubEnv('HOME', directory);
  vi.stubEnv('PATH', directory + '/minimal');
  const bin = directory + '/.local/bin';
  mkdirSync(bin, { recursive: true });
  writeFileSync(bin + '/' + name, `#!${process.execPath}\nif (JSON.stringify(process.argv.slice(2)) !== '["--json"]') process.exit(2); process.stdout.write(${JSON.stringify(JSON.stringify(external()))});`, { mode: 0o755 });
  config.capacitySource!.command = [name, '--json'];
  expect(await capacity.capacitySnapshot(config)).toMatchObject({ source: 'command', status: 'available', cached: false,
    products: [{ product: 'codex', quota: { status: 'available' } }] });
});
