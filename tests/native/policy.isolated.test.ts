import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { taskPriority, priorityPolicy, deliveryBlocker, observeDeliveryBlocker, validatePriorityCatalog } from '../../src/native/policy.js';
import { configuration } from '../fixtures/fixture.js';
import { nativeFixture, nativePage, nativeProcess, nativeRate, catalogFixture } from '../fixtures/native-fixture.js';

it('keeps ranks and switches configured while native options alone select policy', () => {
  const priorities = [{ name: 'critical', rank: 100, blocksOtherDeliveries: true }, { name: 'custom', option: 'Custom', rank: 80 }];
  expect(taskPriority(priorities, 'Urgent')).toBe('critical');
  expect(taskPriority(priorities, 'Custom')).toBe('custom');
  expect(taskPriority(priorities, null)).toBe('unprioritized');
  expect(priorityPolicy([{ name: 'unprioritized', blocksOtherDeliveries: true }], null)).toBeUndefined();
  expect(priorityPolicy(priorities, 'Urgent')?.blocksOtherDeliveries).toBe(true);
  expect(() => taskPriority(priorities, 'High')).toThrow('no configured policy');
  expect(() => validatePriorityCatalog(priorities, catalogFixture())).toThrow('Priority option Custom');
  const blocking = nativeFixture(2);
  blocking.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'urgent', value: 'Urgent' }];
  expect(deliveryBlocker(priorities, null, [blocking])).toBe('Delivery blocked by priority: #2');
  expect(deliveryBlocker(priorities, 'Urgent', [blocking])).toBeNull();
  blocking.state = 'CLOSED';
  expect(deliveryBlocker(priorities, null, [blocking])).toBeNull();
  expect(deliveryBlocker(['critical'], null, [{ ...blocking, state: 'OPEN' }])).toBeNull();
});

it('freshly observes native critical gate and refuses incomplete or unmapped policy data', () => {
  const project = configuration();
  project.githubReadiness!.repository = 'org/repo';
  project.priorities = [{ name: 'critical', blocksOtherDeliveries: true }, 'high'];
  const issue = nativeFixture(); const blocker = nativeFixture(2);
  blocker.issueFieldValues.nodes = [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: 'urgent', value: 'Urgent' }];
  const catalog = catalogFixture();
  const process = nativeProcess(query => {
    if (query.includes('organization(')) return { organization: { issueFields: { nodes: [{ __typename: 'IssueFieldSingleSelect', id: catalog.field.id, name: 'Priority', options: catalog.field.options }], pageInfo: nativePage }, issueTypes: { nodes: catalog.types, pageInfo: nativePage } }, rateLimit: nativeRate };
    return { repository: query.includes('issues(first:') ? { issues: { nodes: [issue, blocker], pageInfo: nativePage } } : { issue }, rateLimit: nativeRate };
  });
  expect(observeDeliveryBlocker(project, 1)).toBe('Delivery blocked by priority: #2');
  const scoped = structuredClone(project);
  Object.assign(scoped.policy, { labelPrefix: 'alpha:', taskReadyLabel: 'alpha:ready', taskWaitingLabel: 'alpha:waiting', taskBacklogLabel: 'alpha:backlog' });
  const execute = vi.mocked(execFileSync);
  const respond = execute.getMockImplementation()!;
  let blockerOwner = 'beta:ready';
  execute.mockImplementation((command, args, options) => {
    const route = /issues\/(\d+)\/labels\?/.exec(String(args?.[1]));
    if (route) return JSON.stringify([{ name: route[1] === '1' ? 'alpha:ready' : blockerOwner }]);
    return respond(command, args, options);
  });
  expect(observeDeliveryBlocker(scoped, 1)).toBeNull();
  blockerOwner = 'alpha:ready';
  expect(observeDeliveryBlocker(scoped, 1)).toBe('Delivery blocked by priority: #2');
  issue.issueFieldValues = structuredClone(blocker.issueFieldValues);
  const count = process.calls.length;
  expect(observeDeliveryBlocker(project, 1)).toBeNull();
  expect(process.calls.length - count).toBe(2);
  project.priorities = ['high'];
  expect(observeDeliveryBlocker(project, 1)).toBeNull();
});
