import { expect, it } from 'vitest';
import { readdirSync, renameSync } from 'node:fs';
import { labelsFixture, observeIssueComments } from '../fixtures/task-fields/labels-fixture.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { digest } from '../../src/publication/github-requirements.js';
import { repositoryStorageKey } from '../../src/github/repository-alias.js';
import { refuseUnfinishedCommand } from '../../src/cli/command-receipt.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { issueProtocolState } from '../../src/publication/github-issue-records.js';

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

it.each([['auto', 'ready'], ['backlog', 'backlog']])('finishes the creation receipt after task-edit leaves the child in %s', (requested, label) => {
  const f = partialCreation();
  f.labels.add('backlog');
  f.edit(requested);
  const repaired = f.created();
  const note = '## External note\n\nPreserve this separate section.';
  repaired.body += `\n\n${note}`;
  const body = readBodyState(repaired.body, repaired.html_url)!;
  expect(body.taskFields).toMatchObject({ parent: { number: 1 } });
  expect(body.requests.map(request => request.command?.exit)).toEqual([null, 0]);
  const coordinator = { role: 'coordinator', sessionId: 'assignment-thread' };
  expect(() => refuseUnfinishedCommand(body, coordinator)).toThrow('task-new');
  const before = f.calls.length;

  expect(f.run()).toMatchObject({ issue: 90, label });
  const recovered = readBodyState(repaired.body, repaired.html_url)!;
  expect(recovered.taskFields).toEqual(body.taskFields);
  expect(recovered.requests[0].command?.finishedAt).not.toBeNull();
  expect(() => refuseUnfinishedCommand(recovered, coordinator)).not.toThrow();
  expect(repaired.body).toContain(note);
  expect(repaired.labels).toContainEqual({ name: 'external' });
  expect(repaired.labels).toContainEqual({ name: label });
  expect(f.calls.slice(before).filter(call => call.method !== 'GET')).toEqual([
    { endpoint: `${f.issueCollection}/90`, method: 'PATCH', input: { body: repaired.body } },
  ]);
  expect(f.run()).toMatchObject({ issue: 90 });
  expect(f.issuePosts()).toHaveLength(1);
});

it.each(['comments', 'repaired comments', 'rolled-back BODY'])('recovers one issue with an unfinished creation receipt in %s', storage => {
  const f = partialCreation();
  const child = f.created();
  const actor = { role: 'supervisor', sessionId: 'creator-thread' };
  if (storage === 'repaired comments') f.edit();
  const before = readBodyState(child.body, child.html_url)!;
  const request = before.requests[0];
  expect(before.issue).toBe(`https://github.com/${f.repository}/issues/0`);
  observeIssueComments(f, 90);
  expect(migrateIssueRecords(f.config, actor, 90, 'comments')).toMatchObject({ changed: true });
  const observe = () => issueProtocolState(f.project.githubReadiness!, { ...child })!;
  expect(observe()).toMatchObject({ issue: child.html_url, requests: before.requests });
  if (storage === 'rolled-back BODY') {
    expect(migrateIssueRecords(f.config, actor, 90, 'body')).toMatchObject({ changed: true });
    expect(observe()).toMatchObject({ issue: child.html_url, requests: before.requests });
  }
  const description = child.body;
  for (let attempt = 0; attempt < 2; attempt++) expect(f.run()).toMatchObject({ issue: 90, label: 'ready' });
  const recovered = observe();
  expect(recovered.issue).toBe(child.html_url);
  expect(recovered.taskFields).toEqual(before.taskFields);
  expect(recovered.requests[0]).toMatchObject({ id: request.id, command: { issue: 90, exit: 0 } });
  if (storage !== 'rolled-back BODY') expect(child.body).toBe(description);
  expect(child.labels).toEqual(expect.arrayContaining([{ name: 'ready' }, { name: 'external' }]));
  expect(f.issuePosts()).toHaveLength(1);
});

it('preserves the receipts when task-edit was interrupted before confirmation', () => {
  const f = partialCreation();
  const child = f.created();
  f.controls.before = (endpoint, method) => {
    const receipt = readBodyState(child.body, child.html_url)!.requests.at(-1)?.command;
    if (endpoint === `${f.issueCollection}/90` && method === 'PATCH' && receipt?.verb === 'task-edit') throw new Error('Interrupted edit');
    return undefined;
  };
  expect(() => f.edit()).toThrow('Interrupted edit');
  f.controls.before = undefined;
  const before = f.calls.length;
  expect(f.run).toThrow('Issue #90 has an unconfirmed task-edit');
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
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
    if (change === 'body during recovery' && reads === 3) child.body += '\nConcurrent note.';
    if (change === 'labels during recovery' && reads === 3) child.labels.push({ name: 'concurrent-label' });
    if (change === 'closed during recovery' && reads === 3) child.state = 'closed';
    return undefined;
  };
  const before = f.calls.length;
  expect(f.run).toThrow(/Issue #90 (closed|admission changed|changed before receipt recovery)/);
  expect(f.calls.slice(before).every(call => call.method === 'GET')).toBe(true);
  expect(f.issuePosts()).toHaveLength(1);
  expect(readBodyState(child.body, child.html_url)!.requests[0].command?.finishedAt).toBeNull();
});

it.each(['scoped', 'legacy'])('creates a new issue without reusing the closed issue’s %s plan', journal => {
  const f = partialCreation();
  f.created().state = 'closed';
  const closedBody = f.created().body;
  if (journal === 'legacy') {
    const requestId = readBodyState(closedBody, f.created().html_url)!.requests[0].id;
    const directory = `${f.config.root}/.state/native-metadata`;
    const legacy = digest({ repository: repositoryStorageKey(f.repository), requestId });
    renameSync(`${directory}/${readdirSync(directory)[0]}`, `${directory}/${legacy}.json`);
  }
  f.controls.before = (endpoint, method, input) => {
    if (endpoint !== f.issueCollection || method !== 'POST') return undefined;
    const issue = f.add(91, ['waiting']);
    issue.body = String(input.body);
    issue.title = String(input.title);
    return JSON.stringify(issue);
  };

  expect(f.run()).toMatchObject({ issue: 91, label: 'ready' });
  expect(f.run()).toMatchObject({ issue: 91, label: 'ready' });
  const replacement = f.issues.get(91)!;
  expect(replacement.labels).toContainEqual({ name: 'priority:low' });
  expect(readBodyState(replacement.body, replacement.html_url)!.requests[0].command).toMatchObject({ issue: 91, exit: 0 });
  expect(f.created().body).toBe(closedBody);
  expect(f.issuePosts()).toHaveLength(2);
});
