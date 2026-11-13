import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { admitCiDispatch, queuedPriorityRuns } from '../../src/ci/ci-priority.js';
import * as ci from '../../src/ci/ci.js';
import { configuration, nativeCiEvidence } from '../fixtures/fixture.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate, catalogFixture } from '../fixtures/native-fixture.js';

it('selects CI precedence from native Priority and never cancels unidentified or unknown-priority work', () => {
  const config = configuration();
  config.projects.example.githubReadiness!.repository = 'org/repo';
  config.projects.example.githubReadiness!.ciSource!.repository = 'org/repo';
  config.projects.example.priorities = [{ name: 'critical', ciPrecedence: true }, 'high'];
  const first = nativeFixture(); const second = nativeFixture(2);
  first.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'urgent', value: 'Urgent' }];
  const catalog = catalogFixture();
  const process = nativeProcess(query => query.includes('organization(')
    ? { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate }
    : { repository: { issues: { nodes: [first, second], pageInfo: nativePage } }, rateLimit: nativeRate });
  const graphql = process.execute.getMockImplementation()!;
  process.execute.mockImplementation((command, args, options) => {
    if (args!.includes('graphql')) return graphql(command, args, options);
    const endpoint = String(args![1]);
    if (endpoint.includes('/pulls?')) return JSON.stringify([
      { number: 17, body: 'Closes #1', head: { ref: 'critical', sha: 'head' } },
      { number: 18, body: 'Closes #2', head: { ref: 'ordinary', sha: 'head' } },
      { number: 19, body: null, head: { ref: 'unknown', sha: 'head' } },
    ]);
    if (endpoint.includes('/actions/')) return JSON.stringify({ total_count: 3, workflow_runs: ['critical', 'ordinary', 'unknown'].map((head_branch, index) => ({ id: index + 1, head_branch, head_sha: 'head', status: 'queued' })) });
    throw new Error('Unexpected REST issue/label observation');
  });
  expect(admitCiDispatch(config, 'example', 17)).toBe(true);
  vi.spyOn(ci, 'ciSnapshot').mockReturnValue({ ...nativeCiEvidence(), status: 'no-run' });
  expect(() => admitCiDispatch(config, 'example', 18)).toThrow('CI for #1 first');
  vi.mocked(ci.ciSnapshot).mockReturnValue(nativeCiEvidence());
  expect(admitCiDispatch(config, 'example', 18)).toBe(false);
  expect(queuedPriorityRuns(config, 'example', 17)).toEqual([2]);
  second.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'new-option', value: 'Unknown' }];
  expect(() => queuedPriorityRuns(config, 'example', 17)).toThrow('no configured policy');
});
