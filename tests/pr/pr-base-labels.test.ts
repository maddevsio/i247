import { afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { refreshOtherPrStateLabels } from '../../src/pr/pr-base-labels.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';
import { bulkLabels, labelSettings } from '../fixtures/pr-label-fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
function fixture(count = 5) {
  const config = labelSettings();
  const data = bulkLabels(count);
  const requests: { query: string; variables: Record<string, string> }[] = [];
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const execute = vi.mocked(execFileSync).mockReset().mockImplementation((_cmd, args, options) => {
    expect(args).toEqual(['api', 'graphql', '--include', '--method', 'POST', '--input', '-']);
    const input = readGithubInput(options, githubGraphqlInputSchema);
    requests.push(input);
    return JSON.stringify({ data: input.query.startsWith('query') ? data : {} });
  });
  return { config, data, requests, execute, refresh: () => refreshOtherPrStateLabels(config, 17, 'main') };
}
it('invalidates every mergeability value in two requests and preserves unrelated labels', () => {
  const { data, requests, refresh } = fixture();
  const nodes = data.repository.pullRequests.nodes;
  nodes[0].mergeable = 'CONFLICTING'; nodes[1].mergeable = 'UNKNOWN';
  nodes[3].number = 17; nodes[4].baseRefName = 'release';
  nodes[2].labels.nodes = [{ id: 'update', name: 'state:needs-update' }, { id: 'bug', name: 'bug' }, { id: 'review', name: 'state:in-review' }];
  refresh();
  expect(requests).toHaveLength(2);
  expect(requests[0].query).toContain('headRefOid baseRefOid baseRefName mergeable mergeStateStatus');
  expect(requests[0].variables).toEqual({ owner: 'maddevsio', name: 'i247', label: 'state:needs-update' });
  expect(requests[1].query).toContain('add20:addLabelsToLabelable');
  expect(requests[1].query).toContain('add21:addLabelsToLabelable');
  expect(requests[1].query).toContain('remove22:removeLabelsFromLabelable');
  for (const absent of ['add22:', '23:', '24:', '"bug"', '"update","review"']) expect(requests[1].query).not.toContain(absent);
});
it('skips drift-free writes and disabled configuration', () => {
  const { data, requests, refresh, config } = fixture(1);
  data.repository.pullRequests.nodes[0].labels.nodes = [{ id: 'update', name: 'state:needs-update' }];
  refresh(); expect(requests).toHaveLength(1);
  delete config.stateLabels; refresh(); expect(requests).toHaveLength(1);
});
it('refuses truncated PR or label connections and missing label IDs before mutation', () => {
  const { data, requests, refresh } = fixture(1);
  data.repository.pullRequests.pageInfo.hasNextPage = true;
  expect(refresh).toThrow();
  data.repository.pullRequests.pageInfo.hasNextPage = false;
  data.repository.pullRequests.nodes[0].labels.pageInfo.hasNextPage = true;
  expect(refresh).toThrow();
  data.repository.pullRequests.nodes[0].labels.pageInfo.hasNextPage = false;
  data.repository.label = null as never;
  expect(refresh).toThrow('Missing configured label state:needs-update; fix: gh label create'); expect(requests).toHaveLength(3);
});
it('propagates transport and partial GraphQL failures for explicit retry', () => {
  const { execute, refresh, requests } = fixture(1);
  execute.mockImplementationOnce(() => JSON.stringify({ errors: [{ message: 'unavailable' }] }));
  expect(refresh).toThrow('GitHub GraphQL request failed');
  execute.mockImplementationOnce(() => { throw new Error('offline'); }); expect(refresh).toThrow('offline');
  execute.mockImplementationOnce(() => JSON.stringify({ data: bulkLabels(1) }))
    .mockImplementationOnce(() => JSON.stringify({ data: {}, errors: [{ message: 'partial mutation' }] }));
  expect(refresh).toThrow('GitHub GraphQL request failed');
  refresh(); expect(requests).toHaveLength(2);
});
