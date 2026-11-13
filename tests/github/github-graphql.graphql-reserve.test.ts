import { setNativePriority } from '../fixtures/native-fixture.js';
import { assign, data, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import * as graphql from '../../src/github/github-graphql.js';
vi.mock('../../src/capacity/capacity-native.js', () => ({ builtinCapacity: vi.fn().mockResolvedValue({ source: 'builtin', status: 'unknown', reason: 'unconnected', observed_at: null, freshness: 'unknown', cached: false, products: [] }) }));
import { capacitySnapshot } from '../../src/capacity/capacity.js';

it.each([1499, 1500, 1501])('checks GraphQL reserve at %s without borrowing REST quota', remaining => {
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue({ remaining, limit: 5000, resets_at: '2026-11-13T00:00:00Z' });
  if (remaining < 1500) expect(() => assign()).toThrow('GraphQL reserve: 1499 left < 1500');
  else expect(() => assign()).not.toThrow();
});
it('preserves configured priority reserve authority and unknown quota', () => {
  const observe = vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue({ remaining: 0, limit: 5000, resets_at: '2026-11-13T00:00:00Z' });
  verbState.f.config.projects.example.priorities = [{ name: 'critical', useCapacityReserve: true }];
  setNativePriority(verbState.f.native.issues.get(8)!, 'Urgent');
  expect(() => assign()).not.toThrow();
  observe.mockReturnValue(null);
  expect(() => assign()).not.toThrow();
});
it('reports low GraphQL capacity using its own configured reserve', async () => {
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue({ remaining: 10, limit: 5000, resets_at: '2026-11-13T00:00:00Z' });
  const config = data.configuration();
  // Existing fixture source avoids local credential/provider probes.
  config.capacitySource = verbState.f.config.capacitySource;
  const result = await capacitySnapshot(config, 'example');
  expect(result.githubGraphql).toMatchObject({ reserve: 1500, status: 'low' });
});
