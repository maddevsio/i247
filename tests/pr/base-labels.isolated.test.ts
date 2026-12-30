import { afterEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { refreshOtherPrStateLabels } from '../../src/pr/base-labels.js';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';
import { bulkLabels, labelSettings } from '../fixtures/pr-label-fixture.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import { configuration } from '../fixtures/fixture.js';
import { readBodyState } from '../fixtures/github-update/legacy-issue-body.js';
import { canonicalText } from '../fixtures/github-fixture.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
function fixture(count = 5) {
  const config = labelSettings();
  const data = bulkLabels(count);
  const installation = issueInstallation(configuration());
  for (const { closingIssuesReferences } of data.repository.pullRequests.nodes) {
    const issue = closingIssuesReferences.nodes[0];
    installation.seed(readBodyState(issue.body, issue.url)!, canonicalText);
    issue.body = canonicalText;
  }
  const requests: { query: string; variables: Record<string, string> }[] = [];
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const execute = vi.mocked(execFileSync).mockReset().mockImplementation((_cmd, args, options) => {
    expect(args).toEqual(['api', 'graphql', '--include', '--method', 'POST', '--input', '-']);
    const input = readGithubInput(options, githubGraphqlInputSchema);
    requests.push(input);
    return JSON.stringify({ data: input.query.startsWith('query') ? data : {} });
  });
  return { config, data, requests, execute, refresh: () => installation.run(() => refreshOtherPrStateLabels(config, 17, 'main')) };
}
it('invalidates published readiness in two requests and preserves unrelated labels', () => {
  const { data, requests, refresh } = fixture();
  const nodes = data.repository.pullRequests.nodes;
  nodes[3].number = 17; nodes[4].baseRefName = 'release';
  nodes[2].labels.nodes = [{ id: 'update', name: 'state:needs-update' }, { id: 'bug', name: 'bug' }, { id: 'review', name: 'state:in-review' }];
  refresh();
  expect(requests).toHaveLength(2);
  expect(requests[0].query).toContain('closingIssuesReferences(first:1){nodes{number url body}}');
  expect(requests[0].variables).toEqual({ owner: 'maddevsio', name: 'i247', label: 'state:needs-update' });
  expect(requests[1].query).toContain('add20:addLabelsToLabelable');
  expect(requests[1].query).toContain('add21:addLabelsToLabelable');
  expect(requests[1].query).toContain('remove22:removeLabelsFromLabelable');
  for (const absent of ['add22:', '23:', '24:', '"bug"', '"update","review"']) expect(requests[1].query).not.toContain(absent);
});
it('leaves Dependabot, external bot, manual and previously mislabeled PRs with copied closing references untouched', () => {
  const { data, requests, refresh } = fixture();
  const [managed, dependabot, externalBot, manual, polluted] = data.repository.pullRequests.nodes;
  for (const pull of [dependabot, externalBot, manual]) {
    pull.closingIssuesReferences.nodes = [];
    pull.labels.nodes = [];
  }
  polluted.closingIssuesReferences = managed.closingIssuesReferences;
  refresh();
  expect(requests).toHaveLength(2);
  expect(requests[1].query).toBe('mutation{add20:addLabelsToLabelable(input:{labelableId:"pr0",labelIds:["update"]}){clientMutationId} remove20:removeLabelsFromLabelable(input:{labelableId:"pr0",labelIds:["ready"]}){clientMutationId}}');
});
it('requires a same-repository Issue linked to the published PR', () => {
  const { data, requests, refresh } = fixture(3);
  const [foreign, unmanaged, differentCandidate] = data.repository.pullRequests.nodes;
  foreign.closingIssuesReferences.nodes[0].url = foreign.closingIssuesReferences.nodes[0].url.replace('maddevsio/i247', 'other/repository');
  unmanaged.closingIssuesReferences.nodes[0].url = 'https://github.com/maddevsio/i247/issues/9999';
  unmanaged.closingIssuesReferences.nodes[0].number = 9999;
  differentCandidate.number = 27;
  refresh();
  expect(requests).toHaveLength(1);
});
it('skips drift-free writes and disabled configuration', () => {
  const { data, requests, refresh, config } = fixture(1);
  data.repository.label = null as never;
  data.repository.pullRequests.nodes[0].labels.nodes = [{ id: 'update', name: 'state:needs-update' }];
  refresh(); expect(requests).toHaveLength(1);
  delete config.stateLabels; refresh(); expect(requests).toHaveLength(1);
});
it('defers only eligible additions when the configured label is missing and refreshes them after provisioning', () => {
  const { data, requests, refresh } = fixture(3);
  const [otherBase, labelled, eligible] = data.repository.pullRequests.nodes;
  const provisioned = data.repository.label;
  data.repository.label = null as never;
  otherBase.baseRefName = 'release';
  labelled.labels.nodes = [{ id: 'update', name: 'state:needs-update' }];
  eligible.baseRefName = 'release';
  refresh();
  expect(requests).toHaveLength(1);
  eligible.baseRefName = 'main';
  expect(refresh).toThrow('Missing configured label state:needs-update');
  expect(requests).toHaveLength(2);
  data.repository.label = provisioned;
  refresh();
  expect(requests).toHaveLength(4);
  expect(requests[3].query).toContain('add22:addLabelsToLabelable');
  expect(requests[3].query).not.toMatch(/(?:add|remove)2[01]:/);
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
