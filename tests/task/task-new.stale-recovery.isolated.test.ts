import { expect, it } from 'vitest';
import { labelsFixture } from '../fixtures/task-fields/labels-fixture.js';
import { refuseUnfinishedCommand } from '../../src/cli/command-receipt.js';

function partialCreation() {
  const f = labelsFixture();
  f.add(1);
  for (const label of ['waiting', 'ready', 'priority:low', 'type:Task']) f.labels.add(label);
  const issueCollection = `repos/${f.repository}/issues`;
  const run = () => f.command('task-new', { role: 'supervisor', session: 'creator-thread', title: 'Labels child', state: 'auto', priority: 'low', text: f.source });
  const created = () => f.issues.get(90)!;
  const issuePosts = () => f.calls.filter(call => call.endpoint === issueCollection && call.method === 'POST');
  f.controls.before = (endpoint, method) => {
    const previous = f.calls.at(-2);
    if (method === 'GET' && endpoint === `${issueCollection}/90` && previous?.method === 'PATCH' &&
        Array.isArray(previous.input.labels) && previous.input.labels.includes('type:Task')) {
      f.controls.before = undefined;
      created().labels.push({ name: 'external' });
    }
    return undefined;
  };
  expect(run).toThrow('Issue #90 changed during labels publication (unrelated labels)');
  const edit = (state = 'auto') => f.command('task-edit', { role: 'supervisor', session: 'creator-thread', issue: '90', state, parent: '#1' });
  return { ...f, created, edit, issueCollection, issuePosts, run };
}

function expectReadOnlyRetryRefusal(f: ReturnType<typeof partialCreation>, reason: string | RegExp) {
  const before = f.calls.length;
  expect(f.run).toThrow(reason);
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
}

it('requires the created issue identity from the POST before binding any retry', () => {
  const f = labelsFixture();
  f.labels.add('ready');
  const endpoint = `repos/${f.repository}/issues`;
  f.controls.before = (path, method) => path === endpoint && method === 'POST'
    ? JSON.stringify({ number: 90, html_url: 'https://github.com/another/repository/issues/90' }) : undefined;
  const run = () => f.command('task-new', { role: 'supervisor', session: 'creator-thread', title: 'Creation fixture', state: 'auto', priority: 'low', text: f.source });
  expect(run).toThrow('GitHub returned an unverified issue identity');
  expect(run).toThrow('Issue create outcome unknown');
  expect(f.calls.filter(call => call.endpoint === endpoint && call.method === 'POST')).toHaveLength(1);
  expect(f.issues.has(90)).toBe(false);
});

it.each([['auto', 'ready'], ['backlog', 'backlog']])('finishes the creation receipt after task-edit leaves the child in %s', (requested, label) => {
  const f = partialCreation();
  f.labels.add('backlog');
  f.edit(requested);
  const repaired = f.created();
  const note = '## External note\n\nPreserve this separate section.';
  repaired.body += `\n\n${note}`;
  const body = f.read(repaired.html_url, repaired.body)!;
  expect(body.taskFields).toMatchObject({ parent: { number: 1 } });
  expect(body.requests.map(request => request.command?.exit)).toEqual([null, 0]);
  const coordinator = { role: 'coordinator', sessionId: 'assignment-thread' };
  expect(() => refuseUnfinishedCommand(body, coordinator)).toThrow('task-new');
  const before = f.calls.length;

  expect(f.run()).toMatchObject({ issue: 90, label });
  const recovered = f.read(repaired.html_url, repaired.body)!;
  expect(recovered.taskFields).toEqual(body.taskFields);
  expect(recovered.requests[0].command?.finishedAt).not.toBeNull();
  expect(() => refuseUnfinishedCommand(recovered, coordinator)).not.toThrow();
  expect(repaired.body).toContain(note);
  expect(repaired.labels).toContainEqual({ name: 'external' });
  expect(repaired.labels).toContainEqual({ name: label });
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.run()).toMatchObject({ issue: 90 });
  expect(f.issuePosts()).toHaveLength(1);
});

it('recovers a bound creation by its local receipt without reading the Issue timeline', () => {
  const f = partialCreation();
  const child = f.created();
  const description = child.body;
  const receipt = f.read(child.html_url, child.body)!.requests[0];
  expect(receipt.command).toMatchObject({ issue: 90, finishedAt: null });
  for (let attempt = 0; attempt < 2; attempt++) expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  expect(f.read(child.html_url, child.body)!.requests[0]).toMatchObject({ id: receipt.id, command: { issue: 90, exit: 0 } });
  expect(child.body).toBe(description);
  expect(child.labels).toEqual(expect.arrayContaining([{ name: 'ready' }, { name: 'external' }]));
  expect(f.issuePosts()).toHaveLength(1);
  expect(f.calls.some(call => call.endpoint.endsWith('/comments'))).toBe(false);
});

it('preserves the receipts when task-edit was interrupted before confirmation', () => {
  const f = partialCreation();
  const child = f.created();
  f.controls.before = (endpoint, method) => {
    const receipt = f.read(child.html_url, child.body)!.requests.at(-1)?.command;
    if (endpoint === `${f.issueCollection}/90` && method === 'PATCH' && receipt?.verb === 'task-edit') throw new Error('Interrupted edit');
    return undefined;
  };
  expect(() => f.edit()).toThrow('Interrupted edit');
  f.controls.before = undefined;
  expectReadOnlyRetryRefusal(f, 'Issue #90 has an unconfirmed task-edit');
});

it.each(['closed', 'admission', 'body during recovery', 'labels during recovery', 'closed during recovery'])('refuses recovery when %s changed, without writing', change => {
  const f = partialCreation();
  f.edit();
  const child = f.created();
  let reads = 0;
  f.controls.before = (endpoint, method) => {
    if (method !== 'GET' || endpoint !== `${f.issueCollection}/90`) return undefined;
    reads++;
    if (change === 'closed' && reads === 1) child.state = 'closed';
    if (change === 'admission' && reads === 1) child.labels = child.labels.filter(label => label.name !== 'ready');
    if (change === 'body during recovery' && reads === 2) child.body += '\nConcurrent note.';
    if (change === 'labels during recovery' && reads === 2) child.labels.push({ name: 'concurrent-label' });
    if (change === 'closed during recovery' && reads === 2) child.state = 'closed';
    return undefined;
  };
  expectReadOnlyRetryRefusal(f, /Issue #90 (closed|admission changed|changed before receipt recovery)/);
  expect(f.read(child.html_url, child.body)!.requests[0].command?.finishedAt).toBeNull();
});

it.each(['closed', 'missing receipt'])('refuses to re-create a bound issue when %s', condition => {
  const f = partialCreation();
  const child = f.created();
  const description = child.body;
  if (condition === 'closed') child.state = 'closed';
  else {
    const state = f.read(child.html_url, description)!;
    state.requests = [];
    f.seed(state, description);
  }
  const reason = condition === 'closed'
    ? 'Issue #90 changed before creation receipt completion'
    : 'Issue #90 has no matching creation receipt';
  expectReadOnlyRetryRefusal(f, reason);
  expect(child.body).toBe(description);
});
