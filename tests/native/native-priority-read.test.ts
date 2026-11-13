import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { readNativePriorities, readNativePriorityIssue } from '../../src/native/native-priority-read.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate } from '../fixtures/native-fixture.js';

it('reads bounded priority-only pages and follows field overflow without unrelated relation queries', () => {
  const first = nativeFixture();
  first.issueFieldValues.pageInfo = { hasNextPage: true, endCursor: 'fields' };
  const process = nativeProcess((query, variables) => {
    if (query.includes('node(id:')) return { node: { issueFieldValues: { nodes: [{ __typename: 'IssueFieldDateValue' }], pageInfo: nativePage } }, rateLimit: nativeRate };
    if (query.includes('issue(number:')) return { repository: { issue: first }, rateLimit: nativeRate };
    return { repository: { issues: { nodes: variables.cursor ? [nativeFixture(2)] : [first], pageInfo: variables.cursor ? nativePage : { hasNextPage: true, endCursor: 'outer' } } }, rateLimit: nativeRate };
  });
  const issues = readNativePriorities('org/repo');
  expect(issues.map(issue => issue.number)).toEqual([1, 2]);
  expect(issues[0].issueFieldValues.nodes).toEqual([{ __typename: 'IssueFieldDateValue' }]);
  expect(readNativePriorityIssue('org/repo', 1).issueFieldValues.nodes).toHaveLength(1);
  expect(process.calls.every(call => !/blockedBy|blocking|subIssues|parent/.test(call.query))).toBe(true);
  expect(process.calls.every(call => call.query.includes('rateLimit{cost remaining resetAt}'))).toBe(true);
});

it('refuses duplicate, closed or foreign priority observations before using them for policy', () => {
  const issue = nativeFixture();
  const response = { repository: { issue, issues: { nodes: [issue, issue], pageInfo: nativePage } }, rateLimit: nativeRate };
  nativeProcess(() => response);
  expect(() => readNativePriorities('org/repo')).toThrow('changed or duplicated');
  response.repository.issues.nodes = [{ ...issue, state: 'CLOSED' }];
  expect(() => readNativePriorities('org/repo')).toThrow('changed or duplicated');
  expect(() => readNativePriorityIssue('another/repo', 1)).toThrow('identity mismatch');
  expect(() => readNativePriorityIssue('org/repo', 2)).toThrow('identity mismatch');
});
