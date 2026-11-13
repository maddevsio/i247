import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { readNativeIssue, readNativeIssues, nativeDependencies, nativePriority } from '../src/native-read.js';
import { nativeCatalog, nativeOption, nativeType } from '../src/native-catalog.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate } from './native-fixture.js';

it('observes native identity, directions and priority without parsing the body or labels', () => {
  const issue = nativeFixture();
  issue.blockedBy.nodes.push({ ...nativeFixture(2), state: 'CLOSED' }, nativeFixture(3));
  issue.issueFieldValues.nodes.push({ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'high', value: 'High' });
  const process = nativeProcess(() => ({ repository: { issue }, rateLimit: nativeRate }));
  const result = readNativeIssue('org/repo', 1);
  expect(nativePriority(result, 'priority')).toBe('High');
  expect(() => nativePriority(result, 'another-field')).toThrow('field identity mismatch');
  const renamed = structuredClone(result); renamed.issueFieldValues.nodes[0].field!.name = 'Renamed';
  expect(() => nativePriority(renamed, 'priority')).toThrow('field identity mismatch');
  expect(nativeDependencies(result)).toEqual({ complete: true, items: [
    { number: 2, state: 'closed', reference: 'https://github.com/org/repo/issues/2', satisfied: true },
    { number: 3, state: 'open', reference: 'https://github.com/org/repo/issues/3', satisfied: false },
  ] });
  expect(process.calls).toHaveLength(1);
  expect(process.calls[0].query).toContain('blockedBy(first:5)');
  expect(process.calls[0].query).not.toMatch(/databaseId|projectCards|body|labels/);
  expect(() => readNativeIssue('another/repo', 1)).toThrow('identity mismatch');
  expect(() => readNativeIssue('org/repo', 0)).toThrow();
  issue.url = issue.url.replace('/org/repo/', '/ORG/Repo/');
  expect(readNativeIssue('org/repo', 1).id).toBe(issue.id);
});

it('paginates outer lists and overflowing relations independently with small bounds', () => {
  const first = nativeFixture();
  first.blocking.pageInfo = { hasNextPage: true, endCursor: 'relations' };
  first.issueFieldValues.pageInfo = { hasNextPage: true, endCursor: 'fields' };
  const process = nativeProcess((query, variables) => {
    if (query.includes('node(id:')) return { node: query.includes('blocking(')
      ? { blocking: { nodes: [nativeFixture(3)], pageInfo: nativePage } }
      : { issueFieldValues: { nodes: [{ __typename: 'IssueFieldDateValue' }], pageInfo: nativePage } }, rateLimit: nativeRate };
    return { repository: { issues: { nodes: variables.cursor ? [nativeFixture(2)] : [first], pageInfo: variables.cursor ? nativePage : { hasNextPage: true, endCursor: 'outer' } } }, rateLimit: nativeRate };
  });
  const result = readNativeIssues('org/repo', true);
  expect(result.map(item => item.number)).toEqual([1, 2]);
  expect(result[0].blocking.nodes[0].number).toBe(3);
  expect(nativePriority(result[0])).toBeNull();
  expect(process.calls).toHaveLength(4);
  expect(process.calls[0].query).toContain('issues(first:10,states:OPEN)');
  readNativeIssues('org/repo');
  expect(process.calls[4].query).toContain('issues(first:10)');
});

it('refuses cursor stalls, malformed values, incomplete observations and partial failures', () => {
  const issue = nativeFixture();
  issue.blockedBy.pageInfo.hasNextPage = true;
  const process = nativeProcess(() => ({ repository: { issue }, rateLimit: nativeRate }));
  expect(() => readNativeIssue('org/repo', 1)).toThrow('pagination stalled');
  issue.blockedBy.pageInfo.endCursor = 'same';
  process.execute.mockReturnValue(JSON.stringify({ data: { repository: { issues: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'same' } } }, rateLimit: nativeRate } }));
  expect(() => readNativeIssues('org/repo')).toThrow('pagination stalled');
  process.execute.mockReturnValue('{"errors":[{"message":"permission"}],"data":{}}');
  expect(() => readNativeIssue('org/repo', 1)).toThrow('GraphQL request failed');
  process.execute.mockReturnValue('{"data":{"repository":null}}');
  expect(() => readNativeIssue('org/repo', 1)).toThrow();
  issue.issueFieldValues.nodes = [{ __typename: 'IssueFieldNumberValue', field: { id: 'p', name: 'Priority' } }];
  expect(() => nativePriority(issue)).toThrow('ambiguous or invalid');
  issue.issueFieldValues.nodes.push(issue.issueFieldValues.nodes[0]);
  expect(() => nativePriority(issue)).toThrow('ambiguous or invalid');
});

function catalogResponse() {
  return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldDate' }, { __typename: 'IssueFieldSingleSelect', id: 'priority', name: 'Priority', options: [{ id: 'urgent', name: 'Urgent' }] }], pageInfo: { ...nativePage } },
    issueTypes: { nodes: [{ id: 'task', name: 'Task', isEnabled: true }, { id: 'bug', name: 'Bug', isEnabled: false }], pageInfo: { ...nativePage } } }, rateLimit: nativeRate };
}

it('discovers admin-owned catalog and refuses missing, disabled and ambiguous selections', () => {
  const response = catalogResponse();
  nativeProcess(() => response);
  const catalog = nativeCatalog('org/repo');
  expect(nativeOption(catalog, 'Urgent')).toBe('urgent');
  expect(nativeType(catalog, 'Task')).toBe('task');
  expect(() => nativeType(catalog, 'Bug')).toThrow('organization admin');
  expect(() => nativeOption(catalog, 'Unknown')).toThrow('organization admin');
  catalog.field.options.push(catalog.field.options[0]);
  expect(() => nativeOption(catalog, 'Urgent')).toThrow('ambiguous');
  response.organization.issueFields.pageInfo.hasNextPage = true;
  expect(() => nativeCatalog('org/repo')).toThrow('pagination stalled');
  response.organization.issueFields.pageInfo.hasNextPage = false;
  response.organization.issueTypes.pageInfo.hasNextPage = true;
  expect(() => nativeCatalog('org/repo')).toThrow('pagination stalled');
  response.organization.issueTypes.pageInfo.hasNextPage = false;
  response.organization.issueFields.nodes = [];
  expect(() => nativeCatalog('org/repo')).toThrow('Priority field missing');
});

it('refuses unavailable catalog and malformed Priority definitions', () => {
  nativeProcess(() => ({ organization: null, rateLimit: nativeRate }));
  expect(() => nativeCatalog('org/repo')).toThrow('fields/types unavailable');
  const response = catalogResponse();
  nativeProcess(() => response);
  const target = response.organization.issueFields.nodes[1];
  target.__typename = 'IssueFieldText';
  expect(() => nativeCatalog('org/repo')).toThrow('Priority field missing');
  target.__typename = 'IssueFieldSingleSelect';
  delete target.id;
  expect(() => nativeCatalog('org/repo')).toThrow('Priority field missing');
  target.id = 'p'; delete target.options;
  expect(() => nativeCatalog('org/repo')).toThrow('Priority field missing');
});

it('refuses duplicate, foreign or closed entries in an open native inventory', () => {
  const issue = nativeFixture();
  const response = { repository: { issues: { nodes: [issue, issue], pageInfo: nativePage } }, rateLimit: nativeRate };
  nativeProcess(() => response);
  expect(() => readNativeIssues('org/repo', true)).toThrow('changed or duplicated');
  response.repository.issues.nodes = [{ ...issue, state: 'CLOSED' }];
  expect(() => readNativeIssues('org/repo', true)).toThrow('changed or duplicated');
  response.repository.issues.nodes = [{ ...issue, url: 'https://github.com/foreign/repo/issues/1' }];
  expect(() => readNativeIssues('org/repo')).toThrow('identity mismatch');
});

it('paginates organization fields and types completely and refuses malformed subsequent pages', () => {
  const response = catalogResponse();
  response.organization.issueFields.pageInfo = { hasNextPage: true, endCursor: 'fields' };
  response.organization.issueTypes.pageInfo = { hasNextPage: true, endCursor: 'types' };
  let malformed = false;
  const process = nativeProcess((_query, variables) => {
    if (!variables.cursor) return response;
    if (malformed) return { organization: null, rateLimit: nativeRate };
    return { organization: variables.cursor === 'fields'
      ? { issueFields: { nodes: [{ __typename: 'IssueFieldText' }], pageInfo: nativePage } }
      : { issueTypes: { nodes: [{ id: 'feature', name: 'Feature', isEnabled: true }], pageInfo: nativePage } }, rateLimit: nativeRate };
  });
  expect(nativeType(nativeCatalog('org/repo'), 'Feature')).toBe('feature');
  expect(process.calls).toHaveLength(3);
  malformed = true;
  expect(() => nativeCatalog('org/repo')).toThrow('fields/types unavailable');
});

it('rejects duplicate native relations and unavailable single-select field identity', () => {
  const issue = nativeFixture();
  issue.blockedBy.nodes = [nativeFixture(2), nativeFixture(2)];
  nativeProcess(() => ({ repository: { issue }, rateLimit: nativeRate }));
  expect(() => readNativeIssue('org/repo', 1)).toThrow('relation collection duplicated');
  issue.blockedBy.nodes = [];
  issue.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue' }];
  expect(() => readNativeIssue('org/repo', 1)).toThrow('field identity unavailable');
});
