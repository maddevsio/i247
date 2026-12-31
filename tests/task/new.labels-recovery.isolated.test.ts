import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { githubGraphqlInputSchema } from '../fixtures/input/github-request.js';
import { labelsFixture, observeIssueComments, respondToScopedIssueLabels } from '../fixtures/task-fields/labels-fixture.js';

type Issue = ReturnType<ReturnType<typeof labelsFixture>['add']>;

function creation(scoped = false) {
  const f = labelsFixture();
  f.add(1);
  const prefix = scoped ? 'alpha:' : '';
  for (const label of ['waiting', 'ready', 'priority:low', 'type:Task', 'i247-managed']) f.labels.add(prefix + label);
  if (scoped) {
    f.config.policy.labelPrefix = prefix;
    f.config.githubReadiness!.trustedApprovers = undefined;
    writeFileSync(f.path, JSON.stringify(f.config));
    f.controls.before = (endpoint, method, input) => respondToScopedIssueLabels(f, endpoint, method, input);
  }
  const run = () => f.command('task-new', { role: 'coordinator', session: 'labels-thread', title: 'Labels child', state: 'auto', priority: 'low', parent: '#1', text: f.source });
  const created = () => f.issues.get(90)!;
  const issuePosts = () => f.calls.filter(call => call.endpoint === `repos/${f.repository}/issues` && call.method === 'POST');
  const receipt = () => f.read(created().html_url, created().body)!.requests[0].command;
  const interleave = (edit: (issue: Issue) => void) => {
    f.controls.before = (endpoint, method) => {
      const previous = f.calls.at(-2);
      if (method === 'GET' && endpoint === `repos/${f.repository}/issues/90` && previous?.method === 'PATCH' &&
          Array.isArray(previous.input.labels) && previous.input.labels.includes('type:Task')) {
        f.controls.before = undefined;
        edit(created());
      }
      return undefined;
    };
  };
  return { ...f, run, created, issuePosts, receipt, interleave };
}

const externalNote = '\n\n## External note\n\nPrivate note added during publication.';
const externalLabel = { name: 'external-triage-label' };

it.each([false, true])('labels creation publishes and verifies one child without writing the parent (scoped=%s)', scoped => {
  const f = creation(scoped);
  f.add(2).title = 'Labels child';
  expect(f.run()).toMatchObject({ issue: 90, label: scoped ? 'alpha:ready' : 'ready' });
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.receipt()).toMatchObject({ issue: 90, exit: 0 });
  expect(f.calls.filter(call => call.method === 'PATCH').every(call => call.endpoint.endsWith('/issues/90'))).toBe(true);
  if (scoped) expect(f.created().labels).toContainEqual({ name: 'alpha:i247-managed' });
  else expect(f.calls).toHaveLength(43);
});

it('recovers the completed creation receipt without a second issue POST', () => {
  const f = creation();
  f.run();
  const comments = observeIssueComments(f, 90);
  const description = f.created().body;
  const before = f.calls.length;
  expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
  expect(comments).toHaveLength(0);
  expect(f.created().body).toBe(description);
});

it.each([
  { field: 'body', edit: (issue: Issue) => { issue.body += externalNote; } },
  { field: 'unrelated labels', edit: (issue: Issue) => { issue.labels.push(externalLabel); } },
])('reports a $field change, then completes the existing child and preserves the edit', ({ field, edit }) => {
  const f = creation();
  f.interleave(edit);
  expect(f.run).toThrow(new Error(`Issue #90 changed during labels publication (${field}); inspect before retry`));
  expect(f.receipt()).toMatchObject({ issue: 90, finishedAt: null });
  expect(f.created().labels).toContainEqual({ name: 'waiting' });
  const before = f.calls.length;
  expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.receipt()).toMatchObject({ issue: 90, exit: 0 });
  expect(f.created().labels).toContainEqual({ name: 'ready' });
  const recovery = f.calls.slice(before);
  expect(recovery).toHaveLength(12);
  expect(recovery.filter(call => call.method !== 'GET').map(call => [call.method, call.endpoint])).toEqual([['PATCH', `repos/${f.repository}/issues/90`]]);
  if (field === 'body') expect(f.created().body).toContain(externalNote);
  else expect(f.created().labels).toContainEqual(externalLabel);
});

it.each(['Labels task.', '## Problem / goal'])('refuses a conflicting body edit to %s without writing or creating an issue', original => {
  const f = creation();
  f.interleave(issue => { issue.body = issue.body.replace(original, 'Changed externally.'); });
  expect(f.run).toThrow('Issue #90 changed during labels publication (body); inspect before retry');
  const before = f.calls.length;
  expect(f.run).toThrow('Issue #90 changed before creation receipt completion; inspect before retrying task-new');
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.receipt()).toMatchObject({ finishedAt: null });
  expect(f.created().body).toContain('Changed externally.');
});

it('finds the unfinished creation receipt when a required inner heading was renamed', () => {
  const f = creation();
  f.interleave(issue => { issue.body += externalNote; });
  expect(f.run).toThrow('Issue #90 changed during labels publication (body)');
  expect(f.receipt()).toMatchObject({ issue: 90, finishedAt: null });
  const editedBody = f.created().body.replace('\n## In scope\n', '\n## Revised scope\n');
  f.created().body = editedBody;
  f.labels.delete('ready');

  const before = f.calls.length;
  expect(f.run).toThrow(new Error('Issue #90 changed before creation receipt completion; inspect before retrying task-new'));
  expect(f.calls.slice(before)).toHaveLength(3);
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.created().body).toBe(editedBody);
  expect(f.created().labels).toContainEqual({ name: 'waiting' });
});

it('creates backlog under the ordinary issue writer without applying READY', () => {
  const f = creation();
  f.labels.add('backlog');
  const create = (state: string) => f.command('task-new', { role: 'coordinator', session: 'labels-thread', title: 'Backlog child', state, text: f.source });
  expect(() => create('auto')).toThrow(/priority/i);
  const result = create('backlog');
  expect(result).toMatchObject({ issue: 90, label: 'backlog' });
  expect(f.created().labels).not.toContainEqual({ name: 'ready' });
});

it('verifies the trusted author of scoped READY after creating an issue', () => {
  const f = creation(true);
  const login = f.config.githubReadiness!.bodyWriter;
  f.config.githubReadiness!.trustedApprovers = [login];
  writeFileSync(f.path, JSON.stringify(f.config));
  const control = f.controls.before!;
  f.controls.before = (endpoint, method, input) => {
    if (endpoint !== 'graphql' || !githubGraphqlInputSchema.parse(input).query.includes('timelineItems')) return control(endpoint, method, input);
    const issue = f.created();
    return JSON.stringify({ data: { repository: { issue: {
      body: issue.body, state: 'OPEN', lastEditedAt: null,
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [{
        __typename: 'LabeledEvent', createdAt: '2026-11-16T09:00:00Z', label: { name: 'alpha:ready' }, actor: { login },
      }] },
    } } } });
  };
  expect(f.run()).toMatchObject({ issue: 90, label: 'alpha:ready' });
  expect(f.calls.some(call => call.endpoint === 'graphql' && String(call.input.query).includes('timelineItems'))).toBe(true);
});

it('creates scoped backlog without publishing READY', () => {
  const f = creation(true);
  f.labels.add('alpha:backlog');
  expect(f.command('task-new', { role: 'coordinator', session: 'labels-thread', title: 'Scoped backlog', state: 'backlog', text: f.source }))
    .toMatchObject({ issue: 90, label: 'alpha:backlog' });
  expect(f.created().labels.map(label => label.name)).toEqual(expect.arrayContaining(['alpha:backlog', 'alpha:i247-managed']));
  expect(f.created().labels).not.toContainEqual({ name: 'alpha:ready' });
});
