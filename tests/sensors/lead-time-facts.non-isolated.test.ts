import { afterEach, expect, it, vi } from 'vitest';
import * as graphql from '../../src/github/github-graphql.js';
import { leadTimeFacts } from '../../src/sensors/lead-time-facts.js';

afterEach(() => vi.restoreAllMocks());

it('batches multiple deliveries into one bounded query without per-task REST reads', () => {
  const repository = { pr0: { mergedAt: null }, ci0: null, pr1: { mergedAt: '2026-11-15T00:00:00Z' }, ci1: { statusCheckRollup: null } };
  const read = vi.spyOn(graphql, 'githubGraphqlRequest').mockReturnValue({ repository });
  expect(leadTimeFacts('example/repo', [{ pr: 17, sha: 'a'.repeat(40) }, { pr: 18, sha: 'b'.repeat(40) }])).toEqual(repository);
  expect(read).toHaveBeenCalledTimes(1);
  const [query, variables] = read.mock.calls[0];
  expect(query).toContain('pr0: pullRequest(number: 17)');
  expect(query).toContain('pr1: pullRequest(number: 18)');
  expect(query).toContain('contexts(first: 100)');
  expect(variables).toEqual({ owner: 'example', name: 'repo' });
});
