import { expect, it } from 'vitest';
import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import { nativePlanFixture } from '../fixtures/native-fixture.js';

it('uses configured label type names and priority rank without native option mappings', () => {
  const f = labelsFixture();
  f.configure(['Chore'], [{ name: 'later', rank: 2 }, { name: 'now', rank: 10, blocksOtherDeliveries: true }]);
  const fields = taskFieldsDriver(f.project);
  const catalog = fields.catalog(f.repository);
  expect(catalog.types.map(type => type.name)).toEqual(['Chore']);
  expect(fields.priorityOptions(f.project.priorities)).toEqual({ later: 'later', now: 'now' });
  fields.validatePriorityCatalog(f.project.priorities, catalog);
  expect(() => fields.validatePriorityCatalog(['absent'], catalog)).toThrow();
  expect(fields.taskPriority(f.project.priorities, 'later')).toBe('later');
  expect(fields.taskPriority(f.project.priorities, null)).toBe('unprioritized');
  expect(() => fields.taskPriority(f.project.priorities, 'foreign')).toThrow('no configured policy');
  expect(fields.priorityPolicy(f.project.priorities, 'now')?.rank).toBe(10);
  expect(taskFieldsDriver('labels').catalog(f.repository).types[0].name).toBe('Task');
});

it('plans, publishes and retries labels, parents and dependencies through the existing interface', () => {
  const f = labelsFixture();
  f.add(1); f.add(2).state = 'closed'; f.add(3);
  const fields = taskFieldsDriver(f.project);
  const issue = fields.readIssue(f.repository, 1);
  const peer = fields.readIssue(f.repository, 2);
  const child = fields.readIssue(f.repository, 3);
  const operations = fields.plan(issue, { priority: 'low', type: 'Bug', parent: peer, blockedBy: [peer], blocking: [child] }, fields.catalog(f.repository));
  const graph = fields.graph([issue, peer, child], operations);
  const plan = { ...nativePlanFixture(operations), repository: f.repository, targets: Object.fromEntries(graph.map(row => [row.id, { repository: f.repository, number: row.number }])) };
  fields.publishBatch(plan);
  const observed = fields.readIssue(f.repository, 1);
  expect(fields.priority(observed)).toBe('low');
  expect(observed.issueType?.name).toBe('Bug');
  expect(observed.parent?.number).toBe(2);
  expect(observed.blocking.nodes.map(row => row.number)).toEqual([3]);
  expect(fields.requireDependencies(observed).items[0].satisfied).toBe(true);
  const issueBody = f.issues.get(1)!;
  const identity = { number: peer.number, id: peer.id, url: peer.url };
  expect(f.read(issueBody.html_url, issueBody.body)?.taskFields).toEqual({ parent: identity, blockedBy: [identity] });
  expect(fields.readIssue(f.repository, 2).subIssues.nodes[0].number).toBe(1);
  const writes = () => f.calls.filter(call => call.method !== 'GET').length;
  const count = writes();
  fields.publishBatch(plan);
  expect(writes()).toBe(count);
  expect(f.labels).toEqual(new Set(['priority:low', 'type:Bug']));
  const clear = fields.plan(observed, { priority: null, type: null, parent: null, blockedBy: [], blocking: [] }, fields.catalog(f.repository));
  fields.publishBatch({ ...plan, operations: clear });
  const empty = fields.readIssue(f.repository, 1);
  expect(fields.priority(empty)).toBeNull(); expect(empty.parent).toBeNull(); expect(empty.blockedBy.nodes).toEqual([]);
  expect(() => fields.requireDependencies(empty)).toThrow('type missing');
});

it('observes delivery priority blockers and dependency waits from labels metadata', () => {
  const f = labelsFixture();
  f.add(1); const critical = f.add(2, ['type:Task', 'priority:critical']);
  const fields = taskFieldsDriver(f.project);
  expect(fields.observeDeliveryAdmission(f.project, 1)).toContain('#2');
  expect(fields.observeDeliveryAdmission(f.project, 2)).toBeNull();
  expect(fields.deliveryBlocker(f.project.priorities, null, [fields.readIssue(f.repository, 2)])).toContain('#2');
  expect(fields.observePriorityPolicies(f.project).find(issue => issue.number === 2)?.policy?.blocksOtherDeliveries).toBe(true);
  critical.state = 'closed';
  expect(fields.deliveryBlocker(f.project.priorities, null, [fields.readIssue(f.repository, 2)])).toBeNull();
  expect(fields.observePriorityPolicies(f.project).map(issue => issue.number)).toEqual([1]);
  expect(fields.observeDeliveryAdmission(f.project, 2)).toBeNull();
  expect(fields.observeDeliveryAdmission(f.project, 1)).toBeNull();
  f.issues.get(1)!.state = 'closed';
  expect(fields.observeDeliveryAdmission(f.project, 1)).toBeNull();
});

it('observes delivery priority across inventory pages with only the target and its dependency read in full', () => {
  const f = labelsFixture();
  const target = f.add(1, ['type:Task']);
  const dependency = f.add(2, undefined, false);
  dependency.state = 'closed';
  for (let number = 3; number <= 100; number++) f.add(number, undefined, false);
  f.add(101, ['priority:critical'], false);
  f.add(102, ['priority:critical'], false).state = 'closed';
  f.add(103, ['priority:critical'], false).pull_request = {};
  const state = f.read(target.html_url, target.body)!;
  state.taskFields = { blockedBy: [{ id: dependency.node_id, number: dependency.number, url: dependency.html_url }] };
  f.seed(state, target.body);
  const issues = `repos/${f.repository}/issues`;
  const page1 = `${issues}?state=all&per_page=100&page=1`;
  const page2 = `${issues}?state=all&per_page=100&page=2`;
  f.controls.before = endpoint => {
    if (endpoint === page1) return JSON.stringify([...f.issues.values()].slice(0, 100));
    if (endpoint === page2) return JSON.stringify([...f.issues.values()].slice(100));
  };
  const fields = taskFieldsDriver(f.project);
  expect(fields.observeDeliveryAdmission(f.project, 1)).toBe('Delivery blocked by priority: #101');
  expect(f.calls.map(call => call.endpoint)).toEqual([`${issues}/1`, page1, page2, `${issues}/2`]);
  dependency.state = 'open';
  expect(() => fields.observeDeliveryAdmission(f.project, 1)).toThrow('Open native dependencies');
  f.calls.length = 0;
  const policies = fields.observePriorityPolicies(f.project);
  expect(policies.find(issue => issue.number === 101)?.policy?.blocksOtherDeliveries).toBe(true);
  expect(policies.some(issue => issue.number === 102 || issue.number === 103)).toBe(false);
  expect(f.calls.map(call => call.endpoint)).toEqual([page1, page2]);
});

it('refuses ambiguous or unconfigured inventory priority and mismatched issue identity', () => {
  const f = labelsFixture();
  const issue = f.add(1, ['priority:high', 'priority:critical']);
  const observe = () => taskFieldsDriver(f.project).observePriorityPolicies(f.project);
  expect(observe).toThrow('Ambiguous or empty priority: labels');
  issue.labels = [{ name: 'priority:foreign' }];
  expect(observe).toThrow('Labels priority foreign has no configured policy');
  issue.html_url = 'https://github.com/elsewhere/repo/issues/1';
  expect(observe).toThrow('Native issue identity mismatch');
});
