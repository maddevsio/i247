import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { planNative, type NativeOperation } from '../src/native-plan.js';
import { applyNativeOperation, nativeOperationState } from '../src/native-write.js';
import { catalogFixture, nativeFixture, nativeProcess, nativeRate } from './native-fixture.js';

it('plans scalar and directed native relations, preserves omission and skips equal values', () => {
  const issue = nativeFixture();
  const catalog = catalogFixture();
  expect(planNative(issue, {}, catalog)).toEqual([]);
  expect(planNative(issue, { priority: null, type: null, parent: null }, catalog)).toEqual([]);
  const operations = planNative(issue, { priority: 'High', type: 'Task', parent: nativeFixture(4), blockedBy: [nativeFixture(2)], blocking: [nativeFixture(3)] }, catalog);
  expect(operations).toEqual([
    { kind: 'priority', issue: issue.id, field: 'priority', from: null, to: 'high' },
    { kind: 'type', issue: issue.id, from: null, to: 'task' },
    { kind: 'parent', issue: issue.id, from: null, to: 'issue-4' },
    { kind: 'dependency', issue: issue.id, from: null, to: 'issue-2' },
    { kind: 'dependency', issue: 'issue-3', from: null, to: issue.id },
  ]);
  issue.issueType = { id: 'task', name: 'Task' };
  issue.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'high', value: 'High' }];
  expect(planNative(issue, { priority: 'High', type: 'Task' }, catalog)).toEqual([]);
  expect(planNative(issue, { priority: null, type: null }, catalog).map(op => op.to)).toEqual([null, null]);
});

it('plans removals and parent replacement explicitly and rejects self or duplicate edges', () => {
  const issue = nativeFixture();
  issue.parent = nativeFixture(2);
  issue.blockedBy.nodes = [nativeFixture(3)];
  issue.blocking.nodes = [nativeFixture(4)];
  const catalog = catalogFixture();
  expect(planNative(issue, { parent: nativeFixture(2), blockedBy: [nativeFixture(3)] }, catalog)).toEqual([]);
  expect(planNative(issue, { parent: nativeFixture(5), blockedBy: [], blocking: [] }, catalog)).toEqual([
    { kind: 'parent', issue: issue.id, from: 'issue-2', to: null },
    { kind: 'parent', issue: issue.id, from: null, to: 'issue-5' },
    { kind: 'dependency', issue: issue.id, from: 'issue-3', to: null },
    { kind: 'dependency', issue: 'issue-4', from: issue.id, to: null },
  ]);
  expect(() => planNative(issue, { parent: issue }, catalog)).toThrow('parent itself');
  expect(() => planNative(issue, { blockedBy: [issue] }, catalog)).toThrow('Self or duplicate');
  expect(() => planNative(issue, { blocking: [nativeFixture(4), nativeFixture(4)] }, catalog)).toThrow('Self or duplicate');
});

function beforeAfter(operation: NativeOperation) {
  const before = nativeFixture();
  const after = nativeFixture();
  if (operation.kind === 'type') {
    before.issueType = operation.from ? { id: operation.from, name: 'Before' } : null;
    after.issueType = operation.to ? { id: operation.to, name: 'After' } : null;
  } else if (operation.kind === 'parent') {
    before.parent = operation.from ? { ...nativeFixture(2), id: operation.from } : null;
    after.parent = operation.to ? { ...nativeFixture(3), id: operation.to } : null;
  } else if (operation.kind === 'dependency') {
    if (operation.from) before.blockedBy.nodes = [{ ...nativeFixture(2), id: operation.from }];
    if (operation.to) after.blockedBy.nodes = [{ ...nativeFixture(2), id: operation.to }];
  } else {
    const field = { id: 'priority', name: 'Priority' };
    if (operation.from) before.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field, value: 'High', optionId: operation.from }];
    if (operation.to) after.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field, value: 'Urgent', optionId: operation.to }];
  }
  return { before, after };
}

it.each([
  ['type', null, 'task', 'updateIssue'], ['type', 'task', null, 'issueTypeId:null'],
  ['priority', null, 'urgent', 'singleSelectOptionId:"urgent"'], ['priority', 'high', null, 'delete:true'],
  ['parent', null, 'issue-2', 'replaceParent:false'], ['parent', 'issue-2', null, 'removeSubIssue'],
  ['dependency', null, 'issue-2', 'addBlockedBy'], ['dependency', 'issue-2', null, 'removeBlockedBy'],
] as const)('applies %s %s → %s with explicit readback and repeat no-op', (kind, from, to, shape) => {
  const operation = { kind, from, to, issue: 'issue-1', ...(kind === 'priority' ? { field: 'priority' } : {}) };
  const { before, after } = beforeAfter(operation);
  let written = false;
  const process = nativeProcess(query => {
    if (query.startsWith('mutation')) { written = true; return { change: { clientMutationId: null } }; }
    return { repository: { issue: written ? after : before }, rateLimit: nativeRate };
  });
  expect(applyNativeOperation('org/repo', 1, operation)).toBe(true);
  expect(process.calls[1].query).toContain(shape);
  expect(process.calls).toHaveLength(3);
  expect(applyNativeOperation('org/repo', 1, operation)).toBe(false);
  expect(process.calls).toHaveLength(4);
});

it('refuses identity/drift and preserves uncertain operations for explicit recovery', () => {
  const operation: NativeOperation = { kind: 'type', issue: 'issue-1', from: null, to: 'task' };
  const issue = nativeFixture();
  expect(() => nativeOperationState(nativeFixture(2), operation)).toThrow('identity mismatch');
  issue.issueType = { id: 'other', name: 'Feature' };
  expect(() => nativeOperationState(issue, operation)).toThrow('changed since planning');
  const process = nativeProcess(query => query.startsWith('mutation') ? { change: { clientMutationId: null } } : { repository: { issue: nativeFixture() }, rateLimit: nativeRate });
  expect(() => applyNativeOperation('org/repo', 1, operation)).toThrow('readback mismatch');
  expect(process.calls).toHaveLength(3);
  process.execute.mockImplementationOnce(() => { throw new Error('uncertain network'); });
  expect(() => applyNativeOperation('org/repo', 1, operation)).toThrow('uncertain network');
});
