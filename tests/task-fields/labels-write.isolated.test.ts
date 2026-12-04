import { expect, it } from 'vitest';
import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { taskFieldsDriver } from '../../src/task-fields/task-fields-driver.js';
import { adoptLabelsPublication } from '../../src/task-fields/labels-write.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { nativePlanFixture } from '../fixtures/native-fixture.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { actors } from '../fixtures/fixture.js';

function planFixture() {
  const f = labelsFixture(); f.add(1); f.add(2); f.add(3);
  const fields = taskFieldsDriver(f.project);
  const plan = { ...nativePlanFixture(), repository: f.repository, targets: Object.fromEntries([1, 2, 3].map(number => [`issue-${number}`, { repository: f.repository, number }])) };
  return { ...f, fields, plan, current: fields.readIssue(f.repository, 1), peer: fields.readIssue(f.repository, 2), catalog: fields.catalog(f.repository) };
}

function commentTransport(f: ReturnType<typeof planFixture>) {
  const comments: { id: number; body: unknown; html_url: string; user: { login: string } }[] = [];
  f.controls.before = (endpoint, method, input) => {
    if (endpoint.includes('/issues/1/comments?')) return JSON.stringify(comments);
    if (!endpoint.endsWith('/issues/1/comments') || method !== 'POST') return;
    const id = comments.length + 1;
    const comment = { id, body: input.body, html_url: f.issues.get(1)!.html_url + `#issuecomment-${id}`, user: { login: f.project.githubReadiness!.bodyWriter } };
    comments.push(comment);
    return JSON.stringify(comment);
  };
  migrateIssueRecords(f.config, actors.coordinator, 1, 'comments');
  return comments;
}

it('publishes labels relationships through comment state and reuses a concurrent matching relationship', () => {
  const f = planFixture();
  const comments = commentTransport(f);
  const issue = f.issues.get(1)!;
  const description = issue.body;
  const operations = f.fields.plan(f.current, { parent: f.peer }, f.catalog);
  const publish = () => f.fields.publishBatch({ ...f.plan, operations });
  publish();
  expect(f.fields.readIssue(f.repository, 1).parent?.number).toBe(2);
  expect(issue.body).toBe(description);
  const applied = comments.pop()!;
  const transport = f.controls.before!;
  let issueReads = 0;
  f.controls.before = (endpoint, method, input) => {
    if (endpoint.endsWith('/issues/1') && ++issueReads === 3) comments.push(applied);
    return transport(endpoint, method, input);
  };
  const previousCalls = f.calls.length;
  publish();
  expect(f.calls.slice(previousCalls).some(call => call.method === 'POST')).toBe(false);
  expect(f.fields.readIssue(f.repository, 1).parent?.number).toBe(2);
});

it('edits labels and native-style relationships on a comment-backed issue through task-edit', () => {
  const f = planFixture();
  commentTransport(f);
  const result = f.command('task-edit', { issue: '1', role: 'coordinator', session: 'director', state: 'auto', parent: '#2' });
  expect(result).toMatchObject({ issue: 1, next: 'Coordinator may assign task #1' });
  expect(f.fields.readIssue(f.repository, 1).parent?.number).toBe(2);
  expect(f.issues.get(1)!.body).not.toContain('Production metadata');
});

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
