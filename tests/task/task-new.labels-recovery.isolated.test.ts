import { expect, it } from 'vitest';
import { labelsFixture, observeIssueComments } from '../fixtures/task-fields/labels-fixture.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { actors } from '../fixtures/fixture.js';

type Issue = ReturnType<ReturnType<typeof labelsFixture>['add']>;

function creation() {
  const f = labelsFixture();
  f.add(1);
  for (const label of ['waiting', 'ready', 'priority:low', 'type:Task']) f.labels.add(label);
  const run = () => f.command('task-new', { role: 'coordinator', session: 'labels-thread', title: 'Labels child', state: 'auto', priority: 'low', parent: '#1', text: f.source });
  const created = () => f.issues.get(90)!;
  const issuePosts = () => f.calls.filter(call => call.endpoint === `repos/${f.repository}/issues` && call.method === 'POST');
  const receipt = () => readBodyState(created().body, created().html_url)!.requests[0].command;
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

it('normal labels creation publishes and verifies one child without writing the parent', () => {
  const f = creation();
  f.add(2).title = 'Labels child';
  expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.receipt()).toMatchObject({ issue: 90, exit: 0 });
  expect(f.calls.filter(call => call.method === 'PATCH').every(call => call.endpoint.endsWith('/issues/90'))).toBe(true);
  expect(f.calls).toHaveLength(45);
});

it('recovers the completed creation receipt after conversion without another issue POST', () => {
  const f = creation();
  f.run();
  const comments = observeIssueComments(f, 90);
  expect(migrateIssueRecords(f.config, actors.coordinator, 90, 'comments')).toMatchObject({ changed: true });
  const description = f.created().body;
  const before = f.calls.length;
  expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
  expect(comments).toHaveLength(1);
  expect(f.created().body).toBe(description);
});

it.each([
  { field: 'body', edit: (issue: Issue) => { issue.body += externalNote; } },
  { field: 'unrelated labels', edit: (issue: Issue) => { issue.labels.push(externalLabel); } },
])('reports a $field change, then completes the existing child and preserves the edit', ({ field, edit }) => {
  const f = creation();
  f.interleave(edit);
  expect(f.run).toThrow(new Error(`Issue #90 changed during labels publication (${field}); inspect before retry`));
  expect(f.receipt()).toMatchObject({ issue: 0, finishedAt: null });
  expect(f.created().labels).toContainEqual({ name: 'waiting' });
  const before = f.calls.length;
  expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.receipt()).toMatchObject({ issue: 90, exit: 0 });
  expect(f.created().labels).toContainEqual({ name: 'ready' });
  const recovery = f.calls.slice(before);
  expect(recovery).toHaveLength(14);
  expect(recovery.filter(call => call.method !== 'GET').map(call => [call.method, call.endpoint])).toEqual([['PATCH', `repos/${f.repository}/issues/90`]]);
  if (field === 'body') expect(f.created().body).toContain(externalNote);
  else expect(f.created().labels).toContainEqual(externalLabel);
});

it.each(['Labels task.', '## Problem / goal'])('refuses a conflicting body edit to %s without writing or creating an issue', original => {
  const f = creation();
  f.interleave(issue => { issue.body = issue.body.replace(`\n${original}`, '\nChanged externally.'); });
  expect(f.run).toThrow('Issue #90 changed during labels publication (body); inspect before retry');
  const before = f.calls.length;
  expect(f.run).toThrow('Issue #90 body conflicts with the original task-new requirements; inspect the existing issue before retry');
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.receipt()).toMatchObject({ finishedAt: null });
  expect(f.created().body).toContain('\nChanged externally.');
});

it('finds the unfinished creation receipt when a required inner heading was renamed', () => {
  const f = creation();
  f.interleave(issue => { issue.body += externalNote; });
  expect(f.run).toThrow('Issue #90 changed during labels publication (body)');
  expect(f.receipt()).toMatchObject({ issue: 0, finishedAt: null });
  const editedBody = f.created().body.replace('\n## In scope\n', '\n## Revised scope\n');
  f.created().body = editedBody;
  f.labels.delete('ready');

  const before = f.calls.length;
  expect(f.run).toThrow(new Error('Issue #90 body conflicts with the original task-new requirements; inspect the existing issue before retry'));
  expect(f.calls.slice(before)).toHaveLength(4);
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.created().body).toBe(editedBody);
  expect(f.created().labels).toContainEqual({ name: 'waiting' });
});
