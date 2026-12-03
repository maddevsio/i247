import { expect, it, vi } from 'vitest';
import { countGithubCall, githubAccountingSnapshot, recordGraphqlCost, withGithubCommand } from '../../src/github/github-accounting.js';

it('returns a deeply frozen unknown snapshot outside a command without exposing counters', () => {
  const snapshot = githubAccountingSnapshot();
  expect(snapshot).toEqual({ calls: 'unknown', writes: 'unknown', core: { calls: 'unknown', writes: 'unknown' }, graphql: { calls: 'unknown', writes: 'unknown', points: 'unknown' } });
  for (const value of [snapshot, snapshot.core, snapshot.graphql]) expect(Object.isFrozen(value)).toBe(true);
  expect(() => Object.assign(snapshot.core, { calls: 4 })).toThrow(TypeError);
});

it('preserves earlier observations and exposes independent bucket deltas', async () => {
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await withGithubCommand(() => {
    const initial = githubAccountingSnapshot();
    countGithubCall('gh', ['api', 'repos/o/r']);
    countGithubCall('gh', ['api', 'repos/o/r/issues', '--method', 'POST']);
    countGithubCall('gh', ['api', 'graphql'], 'query{viewer{login}}');
    expect(githubAccountingSnapshot().graphql.points).toBe('unknown');
    recordGraphqlCost(2);
    const before = githubAccountingSnapshot();
    countGithubCall('gh', ['api', 'graphql'], 'mutation{write}'); recordGraphqlCost(1);
    const after = githubAccountingSnapshot();
    expect(initial.calls).toBe(0);
    expect(before).toEqual({ calls: 3, writes: 1, core: { calls: 2, writes: 1 }, graphql: { calls: 1, writes: 0, points: 2 } });
    expect(after).toEqual({ calls: 4, writes: 2, core: { calls: 2, writes: 1 }, graphql: { calls: 2, writes: 1, points: 3 } });
    expect(Number(after.graphql.calls) - Number(before.graphql.calls)).toBe(1);
    expect(Number(after.core.calls) - Number(before.core.calls)).toBe(0);
    expect(() => Object.assign(after.graphql, { points: 100 })).toThrow(TypeError);
    expect(githubAccountingSnapshot()).toEqual(after);
  });
  stderr.mockRestore();
});

it('keeps pending and unavailable GraphQL costs unknown and resets the next scope', async () => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await withGithubCommand(() => {
    countGithubCall('gh', ['api', 'graphql']);
    countGithubCall('gh', ['api', 'graphql']); recordGraphqlCost(2);
    expect(githubAccountingSnapshot().graphql.points).toBe('unknown');
    recordGraphqlCost(3);
    expect(githubAccountingSnapshot().graphql.points).toBe(5);
    countGithubCall('gh', ['api', 'graphql']); recordGraphqlCost(undefined);
    expect(githubAccountingSnapshot().graphql.points).toBe('unknown');
  });
  await withGithubCommand(() => {
    expect(githubAccountingSnapshot().graphql).toEqual({ calls: 0, writes: 0, points: 0 });
    countGithubCall('gh', ['pr', 'merge']); recordGraphqlCost(1);
    expect(githubAccountingSnapshot().graphql.points).toBe('unknown');
  });
  expect(githubAccountingSnapshot().calls).toBe('unknown');
});

it('isolates asynchronous overlapping and nested command lifetimes', async () => {
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  const first = withGithubCommand(async () => {
    countGithubCall('gh', ['api', 'graphql']);
    const before = githubAccountingSnapshot();
    await pending;
    expect(githubAccountingSnapshot()).toEqual(before);
    recordGraphqlCost(7);
    expect(githubAccountingSnapshot().graphql.points).toBe(7);
  });
  await withGithubCommand(async () => {
    countGithubCall('gh', ['api', 'user']);
    await Promise.resolve();
    expect(githubAccountingSnapshot().core.calls).toBe(1);
    expect(githubAccountingSnapshot().graphql.calls).toBe(0);
    expect(withGithubCommand(() => { expect(githubAccountingSnapshot().calls).toBe(0); })).toBeUndefined();
    expect(githubAccountingSnapshot().calls).toBe(1);
  });
  expect(githubAccountingSnapshot().calls).toBe('unknown');
  resume(); await first;
});
