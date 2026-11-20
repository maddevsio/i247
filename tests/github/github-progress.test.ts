import { expect, it, vi } from 'vitest';
import { countGithubCall, recordGraphqlCost, withGithubCommand } from '../../src/github/github-accounting.js';
import { githubProgressCounters } from '../../src/github/github-progress.js';
import { commandPhase, withPhaseProgress } from '../../src/platform/command-progress.js';

it('wires actual command counters into phase summaries and preserves unknown points', async () => {
  expect(githubProgressCounters()).toEqual({ calls: null, writes: null, points: null });
  const write = vi.fn<(message: string) => void>();
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  await withGithubCommand(() => withPhaseProgress('deliver', () => {
    countGithubCall('gh', ['api', 'user']);
    commandPhase('merge');
    countGithubCall('gh', ['api', 'graphql'], 'mutation{write}'); recordGraphqlCost(2);
    commandPhase('close');
    countGithubCall('gh', ['issue', 'close']);
  }, { clock: () => 0, counters: githubProgressCounters, write }));
  expect(write.mock.calls.map(call => call[0])).toContain('deliver: merge 0.0s; calls 1, writes 1, points 2\n');
  expect(write.mock.calls.at(-1)![0]).toBe('deliver: total 0.0s; calls 3, writes 2, points unknown\n');
});
