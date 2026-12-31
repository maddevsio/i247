import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { labelsFixture, respondToScopedIssueLabels } from '../fixtures/task-fields/labels-fixture.js';
import { syncIssueStateLabel } from '../../src/pr/state-label.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { resolveLabelConfiguration } from '../../src/config/cooperative-labels.js';
import { taskFieldsDriver } from '../../src/task-fields/driver.js';
import { labelsPublishBatch, requireLabelsPublication } from '../../src/task-fields/labels-write.js';
import { nativePlanFixture } from '../fixtures/native-fixture.js';

function planFixture() {
  const f = labelsFixture(); f.add(1); f.add(2); f.add(3);
  const fields = taskFieldsDriver(f.project);
  const plan = { ...nativePlanFixture(), repository: f.repository, targets: Object.fromEntries([1, 2, 3].map(number => [`issue-${number}`, { repository: f.repository, number }])) };
  return { ...f, fields, plan, current: f.inInstallation(() => fields.readIssue(f.repository, 1)), peer: f.inInstallation(() => fields.readIssue(f.repository, 2)), catalog: fields.catalog(f.repository) };
}

it('publishes and rereads a labels relationship without changing the Issue description', () => {
  const f = planFixture();
  const description = f.issues.get(1)!.body;
  const operations = f.fields.plan(f.current, { parent: f.peer }, f.catalog);
  f.inInstallation(() => f.fields.publishBatch({ ...f.plan, operations }));
  expect(f.inInstallation(() => f.fields.readIssue(f.repository, 1)).parent?.number).toBe(2);
  expect(f.issues.get(1)!.body).toBe(description);
});

it('edits labels and native-style relationships on an issue through task-edit', () => {
  const f = planFixture();
  const result = f.command('task-edit', { issue: '1', role: 'coordinator', session: 'director', state: 'auto', parent: '#2' });
  expect(result).toMatchObject({ issue: 1, next: 'Coordinator may assign task #1' });
  expect(f.inInstallation(() => f.fields.readIssue(f.repository, 1)).parent?.number).toBe(2);
  expect(f.issues.get(1)!.body).not.toContain('Production metadata');
});

it('refuses a mutation whose write acknowledgement does not match its readback', () => {
  const f = planFixture();
  const issue = f.inInstallation(() => f.fields.readIssue(f.repository, 1));
  const operations = f.fields.plan(issue, { priority: 'low' }, f.fields.catalog(f.repository));
  f.controls.before = (_endpoint, method) => method === 'PATCH' ? '{}' : undefined;
  expect(() => f.inInstallation(() => f.fields.publishBatch({ ...f.plan, operations }))).toThrow('readback mismatch');
});

it('refuses invalid metadata, foreign targets, changed peers and concurrent edits', () => {
  const f = planFixture();
  const operations = f.fields.plan(f.current, { blockedBy: [f.peer] }, f.catalog);
  const issue = f.issues.get(1)!;
  f.plan.targets['issue-1'].repository = 'foreign/repo';
  expect(() => f.inInstallation(() => f.fields.publishBatch({ ...f.plan, operations }))).toThrow('outside configured');
  f.plan.targets['issue-1'].repository = f.repository;
  f.issues.get(2)!.node_id = 'changed';
  expect(() => f.inInstallation(() => f.fields.publishBatch({ ...f.plan, operations }))).toThrow('target identity mismatch');
  const before = { ...issue, labels: [...issue.labels] };
  const after = { ...issue, body: issue.body + '\nConcurrent edit', labels: [...issue.labels, { name: 'concurrent' }] };
  expect(() => requireLabelsPublication(before, after, before.body, 1)).toThrow('Issue #1 changed during labels publication (body and unrelated labels)');
});

it('does not repeat a label applied after the first inventory read', () => {
  const f = planFixture();
  const operations = f.fields.plan(f.current, { priority: 'low' }, f.catalog);
  const before = f.calls.length;
  let reads = 0;
  f.controls.before = (endpoint, method) => {
    if (endpoint.endsWith('/issues/1') && method === 'GET' && ++reads === 2) {
      const issue = f.issues.get(1)!;
      issue.labels = [...issue.labels.filter(label => !label.name.startsWith('priority:')), { name: 'priority:low' }];
    }
    return undefined;
  };
  f.inInstallation(() => f.fields.publishBatch({ ...f.plan, operations }));
  expectReads(f.calls.slice(before));
});

it('refuses a relationship write without a task record or an Issue description', () => {
  const f = planFixture();
  const operations = f.fields.plan(f.current, { parent: f.peer }, f.catalog);
  Object.assign(f.issues.get(1)!, { body: null });
  const before = f.calls.length;
  expect(() => labelsPublishBatch({ ...f.plan, operations })).toThrow('Labels relations require managed task metadata');
  expectReads(f.calls.slice(before));
});


it('edits scoped type, priority and admission while retaining user labels', () => {
  const f = labelsFixture();
  f.config.policy.labelPrefix = 'alpha:';
  f.config.roles.coordinator.permissions.push('task.backlog');
  writeFileSync(f.path, JSON.stringify(f.config));
  const issue = f.add(1, ['alpha:ready', 'alpha:type:Task', 'alpha:priority:high', 'customer']);
  f.labels.add('alpha:backlog');
  f.labels.add('alpha:i247-managed');
  f.labels.add('alpha:priority:low');
  f.labels.add('alpha:type:Bug');
  f.controls.before = (endpoint, method, input) => respondToScopedIssueLabels(f, endpoint, method, input);
  expect(f.command('task-edit', { issue: '1', role: 'coordinator', session: 'director', state: 'backlog', priority: 'low', type: 'Bug', text: f.source.replace('Labels task.', 'Updated scoped task.') })).toMatchObject({ issue: 1 });
  expect(issue.body).toContain('Updated scoped task.');
  expect(issue.labels.map(label => label.name).sort()).toEqual(['alpha:backlog', 'alpha:i247-managed', 'alpha:priority:low', 'alpha:type:Bug', 'customer']);
  f.labels.add('alpha:ready');
  expect(f.command('task-edit', { issue: '1', role: 'coordinator', session: 'director', state: 'auto' })).toMatchObject({ issue: 1 });
  expect(issue.labels).toContainEqual({ name: 'alpha:ready' });
  expect(f.calls.filter(call => call.endpoint.endsWith('/issues/1')).every(call => !Object.hasOwn(call.input, 'labels'))).toBe(true);
});

function expectReads(calls: ReturnType<typeof labelsFixture>['calls']) {
  expect(calls.map(call => call.method).filter(method => method !== 'GET')).toEqual([]);
}

it('clears only the scoped priority label', () => {
  const f = planFixture();
  const { policy, readiness } = resolveLabelConfiguration({ ...f.project.policy, labelPrefix: 'alpha:' }, f.project.githubReadiness, f.project.tasks, f.project.priorities);
  Object.assign(f.project, { policy, githubReadiness: readiness });
  const issue = f.issues.get(1)!;
  issue.labels = ['alpha:ready', 'alpha:type:Task', 'alpha:priority:high', 'beta:priority:low', 'customer'].map(name => ({ name }));
  f.controls.before = (endpoint, method, input) => respondToScopedIssueLabels(f, endpoint, method, input);
  const fields = taskFieldsDriver(f.project);
  const current = fields.readIssue(f.repository, 1);
  const operations = fields.plan(current, { priority: null }, fields.catalog(f.repository));
  fields.publishBatch({ ...f.plan, operations });
  expect(issue.labels.map(label => label.name)).toEqual(['alpha:ready', 'alpha:type:Task', 'beta:priority:low', 'customer']);
});

it('keeps a scoped issue state label absent after assignment release', () => {
  const f = labelsFixture();
  const issue = f.add(1, ['alpha:ready', 'alpha:in-progress', 'beta:in-progress']);
  const policy = { ...f.config.policy, labelPrefix: 'alpha:', taskReadyLabel: 'alpha:ready' };
  const settings = readinessForIssue({ ...f.project.githubReadiness!, installation: f.config, policy,
    issueStateLabels: { 'in-progress': { name: 'alpha:in-progress', color: 'ededed' } },
  }, issue.number);
  f.controls.before = (endpoint, method, input) => respondToScopedIssueLabels(f, endpoint, method, input);
  syncIssueStateLabel(settings);
  const count = f.calls.length;
  syncIssueStateLabel(settings);
  expect(issue.labels.map(label => label.name)).toEqual(['alpha:ready', 'beta:in-progress']);
  expectReads(f.calls.slice(count));
});
