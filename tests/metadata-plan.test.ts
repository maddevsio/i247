import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { planMigration } from '../src/metadata-plan.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate, catalogFixture } from './native-fixture.js';
import type { MigrationSource } from '../src/metadata-source.js';
const revision = 'a'.repeat(40);
function source(number = 1, depends = '—'): MigrationSource {
  return { id: `issue-${number}`, number, body: `| Field | Value |\n| --- | --- |\n| Parent | — |\n| Depends on | ${depends} |\n| Blocks | — |\n\nTask.`, state: 'OPEN', updatedAt: '2026-11-13T00:00:00Z', labels: { nodes: [{ id: 'old-high', name: 'priority:high' }], pageInfo: nativePage } };
}
function scenario() {
  const issues = new Map([nativeFixture(), nativeFixture(2)].map(issue => [issue.number, issue]));
  const catalog = catalogFixture();
  const process = nativeProcess(query => {
    if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types.map(type => ({ ...type, isEnabled: true })), pageInfo: nativePage } }, rateLimit: nativeRate };
    const number = Number(/issue\(number:(\d+)\)/.exec(query)![1]);
    return { repository: { issue: issues.get(number) }, rateLimit: nativeRate };
  });
  return { issues, process };
}
it('builds a deterministic read-only plan with deduplicated edges and full before source', () => {
  const { process } = scenario();
  const one = source(1, '#2');
  const two = source(2);
  two.body = two.body!.replace('| Blocks | — |', '| Blocks | #1 |');
  const plan = planMigration('org/repo', revision, 'config', [one, two], { high: 'High' });
  expect(plan.operations.filter(operation => operation.kind === 'dependency')).toEqual([{ kind: 'dependency', issue: 'issue-1', from: null, to: 'issue-2' }]);
  expect(plan.items[0].afterBody).not.toContain('| Field');
  expect(plan.items[0].beforeBody).toBe(one.body);
  expect(plan.targets['issue-2']).toEqual({ repository: 'org/repo', number: 2 });
  expect(process.calls.every(call => call.query.startsWith('query'))).toBe(true);
  expect(plan).toEqual(planMigration('org/repo', revision, 'config', [one, two], { high: 'High' }));
});

it('preserves native values when legacy is absent and rejects conflicts before any writes', () => {
  const { issues } = scenario();
  const one = source();
  expect(() => planMigration('org/repo', revision, 'c', [one], {})).toThrow('no configured native option');
  issues.get(1)!.issueType = { id: 'bug', name: 'Bug' };
  expect(() => planMigration('org/repo', revision, 'c', [one], { high: 'High' })).toThrow('type conflict');
  issues.get(1)!.issueType = null;
  issues.get(1)!.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'urgent', value: 'Urgent' }];
  expect(() => planMigration('org/repo', revision, 'c', [one], { high: 'High', critical: 'Urgent' })).toThrow('priority conflict');
  one.labels.nodes = []; one.body = 'Already native.';
  expect(() => planMigration('org/repo', revision, 'c', [one], {})).toThrow('native priority has no configured mapping');
  expect(planMigration('org/repo', revision, 'c', [one], { critical: 'Urgent' }).operations).toEqual([]);
});

it('refuses changed identity, self-links, conflicting parents and dependency cycles', () => {
  const { issues } = scenario();
  const one = source(1, '#2');
  expect(() => planMigration('org/repo', revision, 'c', [{ ...one, id: 'other' }], { high: 'High' })).toThrow('identity or state');
  issues.get(1)!.state = 'CLOSED';
  expect(() => planMigration('org/repo', revision, 'c', [one], { high: 'High' })).toThrow('identity or state');
  issues.get(1)!.state = 'OPEN';
  expect(() => planMigration('org/repo', revision, 'c', [one, source(2, '#1')], { high: 'High' })).toThrow('cycle');
  issues.get(1)!.parent = { ...nativeFixture(3) };
  one.body = one.body!.replace('| Parent | — |', '| Parent | #2 |');
  expect(() => planMigration('org/repo', revision, 'c', [one], { high: 'High' })).toThrow('parent conflict');
});

it('keeps empty unrelated open issues intact and treats matching native and legacy values as no-ops', () => {
  const { issues } = scenario();
  const empty = source(); empty.body = null; empty.labels.nodes = [];
  expect(planMigration('org/repo', revision, 'c', [empty], {}).items[0]).toMatchObject({ beforeBody: '', afterBody: '', removeLabels: [] });
  empty.labels.nodes = [{ id: 'old-high', name: 'priority:high' }];
  expect(planMigration('org/repo', revision, 'c', [empty], { high: 'High' }).operations).toEqual([{ kind: 'priority', issue: 'issue-1', field: 'priority', from: null, to: 'high' }]);
  issues.get(1)!.issueType = { id: 'task', name: 'Task' };
  issues.get(1)!.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'high', value: 'High' }];
  expect(planMigration('org/repo', revision, 'c', [source()], { high: 'High' }).operations).toEqual([]);
});
