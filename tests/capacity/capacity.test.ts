import { config, directory, execute, observed } from '../fixtures/capacity-command-fixture.js';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';
import * as githubProcess from '../../src/github/github-process.js';
import * as graphql from '../../src/github/github-graphql.js';

it('uses the builtin collector when no external source is configured', async () => {
  delete config.capacitySource;
  const snapshot = { source: 'builtin', status: 'unknown', reason: null, observed_at: null, freshness: 'unknown', cached: false, products: [] } as const;
  const builtin = vi.spyOn(await import('../../src/capacity/capacity-native.js'), 'builtinCapacity').mockResolvedValue({ ...snapshot, products: [] });
  expect(await capacity.capacitySnapshot(config)).toEqual({ ...snapshot, github: null, githubGraphql: null });
  expect(builtin).toHaveBeenLastCalledWith(3600000);
  config.projects.example.policy.capacityHistoryMs = 7;
  await capacity.capacitySnapshot(config, 'example');
  expect(builtin).toHaveBeenLastCalledWith(7);
});

it('includes live GitHub core quota alongside external observations without caching it', async () => {
  vi.mocked(githubProcess.githubCore).mockReturnValue({ remaining: 123, limit: 5000, resets_at: '2026-11-10T14:33:00Z' });
  expect((await capacity.capacitySnapshot(config)).github).toEqual({ remaining: 123, limit: 5000, resets_at: '2026-11-10T14:33:00Z', reserve: 1000, status: 'low' });
  vi.mocked(graphql.githubGraphqlQuota).mockReturnValue({ remaining: 4321, limit: 5000, resets_at: '2026-11-10T14:33:00Z' });
  expect((await capacity.capacitySnapshot(config)).githubGraphql).toEqual({ remaining: 4321, limit: 5000, resets_at: '2026-11-10T14:33:00Z', reserve: 1500, status: 'available' });
  config.projects.other = { ...config.projects.example, capacity: { github: { reserve: 2000, graphqlReserve: 1500 } } };
  expect((await capacity.capacitySnapshot(config)).github).toMatchObject({ reserve: 2000, status: 'low' });
  config.projects.other.capacity.github.reserve = 0;
  config.projects.example.capacity.github.reserve = 123;
  expect((await capacity.capacitySnapshot(config)).github).toMatchObject({ reserve: 123, status: 'available' });
  vi.mocked(githubProcess.githubCore).mockReturnValue(null);
  expect(await capacity.capacitySnapshot(config)).toMatchObject({ cached: true, github: null });
  expect(JSON.parse(readFileSync(config.capacitySource!.cacheFile, 'utf8')).snapshot).not.toHaveProperty('github');
});

it('applies factory and selected project reuse/freshness timings and rejects unknown projects before I/O', async () => {
  config.policy.capacityReuseMs = 10;
  config.policy.capacityFreshMs = 20;
  await capacity.capacitySnapshot(config);
  vi.mocked(Date.now).mockReturnValue(Date.parse(observed) + 10);
  expect((await capacity.capacitySnapshot(config)).cached).toBe(false);
  config.projects.example.policy.capacityReuseMs = 50;
  config.projects.example.policy.capacityFreshMs = 5;
  expect(await capacity.capacitySnapshot(config, 'example')).toMatchObject({ cached: true, status: 'unknown', reason: 'stale' });
  expect(await capacity.capacitySnapshot(config)).toMatchObject({ cached: true, status: 'available' });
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
