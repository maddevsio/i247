import { expect, it } from 'vitest';
import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import { adoptLabelsPublication } from '../../src/task-fields/labels-write.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { nativePlanFixture } from '../fixtures/native-fixture.js';

function planFixture() {
  const f = labelsFixture(); f.add(1); f.add(2); f.add(3);
  const fields = taskFieldsDriver(f.project);
  const plan = { ...nativePlanFixture(), repository: f.repository, targets: Object.fromEntries([1, 2, 3].map(number => [`issue-${number}`, { repository: f.repository, number }])) };
  return { ...f, fields, plan, current: fields.readIssue(f.repository, 1), peer: fields.readIssue(f.repository, 2), catalog: fields.catalog(f.repository) };
}

it('recovers a parent replacement after the removal completed and the addition failed', () => {
  const f = planFixture();
  const read = () => f.fields.readIssue(f.repository, 1);
  const catalog = f.fields.catalog(f.repository);
  f.fields.publishBatch({ ...f.plan, operations: f.fields.plan(read(), { parent: f.fields.readIssue(f.repository, 2) }, catalog) });
  const operations = f.fields.plan(read(), { parent: f.fields.readIssue(f.repository, 3) }, catalog);
  let writes = 0;
  f.controls.before = (_endpoint, method) => { if (method === 'PATCH' && ++writes === 2) throw new Error('Addition interrupted'); return undefined; };
  expect(() => f.fields.publishBatch({ ...f.plan, operations })).toThrow('Addition interrupted');
  expect(read().parent).toBeNull();
  f.controls.before = undefined;
  f.fields.publishBatch({ ...f.plan, operations });
  expect(read().parent?.number).toBe(3);
});

it('refuses a mutation whose write acknowledgement does not match its readback', () => {
  const f = planFixture();
  const issue = f.fields.readIssue(f.repository, 1);
  const operations = f.fields.plan(issue, { priority: 'low' }, f.fields.catalog(f.repository));
  f.controls.before = (_endpoint, method) => method === 'PATCH' ? '{}' : undefined;
  expect(() => f.fields.publishBatch({ ...f.plan, operations })).toThrow('readback mismatch');
});

it('refuses invalid metadata, foreign targets, changed peers and concurrent edits', () => {
  const f = planFixture();
  const operations = f.fields.plan(f.current, { blockedBy: [f.peer] }, f.catalog);
  const issue = f.issues.get(1)!;
  const body = issue.body;
  Object.assign(issue, { body: null });
  expect(() => f.fields.publishBatch({ ...f.plan, operations })).toThrow('require managed');
  issue.body = body;
  f.plan.targets['issue-1'].repository = 'foreign/repo';
  expect(() => f.fields.publishBatch({ ...f.plan, operations })).toThrow('outside configured');
  f.plan.targets['issue-1'].repository = f.repository;
  f.issues.get(2)!.node_id = 'changed';
  expect(() => f.fields.publishBatch({ ...f.plan, operations })).toThrow('target identity mismatch');
  const before = { ...issue, labels: [...issue.labels] };
  const state = readBodyState(issue.body, issue.html_url)!;
  const after = { ...issue, body: issue.body + '\nConcurrent edit', labels: [...issue.labels, { name: 'concurrent' }] };
  expect(() => adoptLabelsPublication(before, after, state, 1)).toThrow('Issue #1 changed during labels publication (body and unrelated labels)');
  expect(() => adoptLabelsPublication(before, { ...after, body: after.body.replace('```json', '```invalid') }, state, 1)).toThrow('Issue #1 changed during labels publication (body and unrelated labels)');
});
