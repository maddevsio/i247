import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { issueProtocolState, issueRecordGeneration, publishIssueRecord } from '../../src/publication/github-issue-records.js';
import { checkpointRecord, parseCommentRecord, renderCommentRecord, transitionRecord } from '../../src/publication/github-comment-record.js';
import { writeDeliveryState } from '../../src/delivery/github-delivery-record.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { requirements } from '../../src/publication/github-requirements.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { bodyTime, canonicalState, canonicalText, checkpointRequest, githubFixture } from '../fixtures/github-fixture.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let fixture: ReturnType<typeof githubFixture>;
beforeEach(() => { vi.mocked(execFileSync).mockReset(); fixture = githubFixture(); });

const issue = () => fixture.issues.get(8)!;
const settings = () => readinessForIssue(fixture.config.githubReadiness!, 8);
const observed = () => issueProtocolState(settings(), { ...issue() })!;
const migrate = (storage: 'comments' | 'body' = 'comments') => migrateIssueRecords(fixture.config, actors.coordinator, 8, storage);
const comments = () => fixture.comments.get(8)! as { body: string; id: number; user: { login: string } }[];
const message = (index: number) => comments()[index].body.split('\n\n')[0];

it('converts and rolls back one issue with active ownership and an unfinished candidate receipt', () => {
  const state = canonicalState();
  const prose = canonicalText + 'Ω'.repeat(15_500);
  state.requirements = requirements(prose);
  state.requests.push({ id: 'pending-review', digest: 'a'.repeat(64), publication: {
    pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: 'lost response',
  } });
  fixture.setState(state, prose);
  expect(Buffer.byteLength(issue().body)).toBeGreaterThan(62_000);
  expect(migrate()).toMatchObject({ changed: true, mode: 'comments' });
  expect(issue().body).toContain(prose);
  const checkpoint = parseCommentRecord(comments()[0].body);
  expect(checkpoint).toMatchObject({ kind: 'checkpoint', state: { assignment: state.assignment, requests: state.requests } });
  if (checkpoint?.kind !== 'checkpoint') throw new Error('Expected checkpoint');
  expect(checkpoint.state.requirements).not.toHaveProperty('snapshot');
  expect(migrate()).toMatchObject({ changed: false });
  expect(migrate('body')).toMatchObject({ changed: true });
  expect(fixture.state()).toMatchObject({ assignment: state.assignment, requests: state.requests, requirements: state.requirements });
  expect(migrate()).toMatchObject({ changed: true });
  expect(observed().requests).toEqual(state.requests);
});

it('recovers a lost comment response by observing the operation before posting again', () => {
  migrate();
  const description = issue().body;
  const request = checkpointRequest(observed(), 'observed-request');
  fixture.afterWrite(endpoint => { if (endpoint.endsWith('/comments')) throw new Error('lost POST response'); });
  expect(() => updateGithubTask(fixture.config, actors.implementer, request)).toThrow('Canonical write failed or uncertain');
  expect(observed().requests.map(item => item.id)).toEqual(['observed-request']);
  fixture.afterWrite();
  expect(updateGithubTask(fixture.config, actors.implementer, request)).toMatchObject({ changed: false, status: 'recorded' });
  expect(comments()).toHaveLength(3);
  expect(issue().body).toBe(description);
  expect(projectTaskStatus(fixture.config.githubReadiness!, 8)).toMatchObject({ source: 'managed-comments', owner: 'worker', requirementsCurrent: true });
});

it('keeps a published start unfinished when its first readback is stale', () => {
  migrate();
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  let posted = false;
  let stale = false;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    const reply = transport(command, args, options);
    const endpoint = String(args?.[1]);
    if (!posted && endpoint.endsWith('/issues/8/comments') && args?.includes('POST')) {
      posted = true;
      stale = true;
    }
    if (!stale || !endpoint.includes('/issues/8/comments?')) return reply;
    stale = false;
    const entries = JSON.parse(String(reply)) as unknown[];
    return JSON.stringify(entries.slice(0, -1));
  });
  const start = () => runTaskVerb(fixture.config, actors.implementer, { projectId: 'example', issue: 8, command: 'task-start' });
  expect(start).toThrow('Issue comment readback mismatch');
  expect(observed().requests[0].command!.finishedAt).toBeNull();
  expect(start()).toHaveProperty('command', 'task-start');
  expect(observed().requests).toHaveLength(1);
  expect(observed().requests[0].command!.exit).toBe(0);
});

it('replays independent comments on one paginated issue and ignores a forgery from another login', () => {
  migrate();
  const description = issue().body;
  const before = observed();
  const generation = issueRecordGeneration(description)!;
  const add = (id: string) => {
    const after = structuredClone(before);
    after.requests.push({ id, digest: 'a'.repeat(64), publication: null });
    return transitionRecord(before, after, generation)!;
  };
  publishIssueRecord(settings(), add('first'));
  const forged = { ...comments()[1], id: 1000, user: { login: 'external' } };
  comments().push(...Array.from({ length: 99 }, (_, index) => ({ ...forged, id: index + 3 })));
  const beforePublication = fixture.calls.length;
  publishIssueRecord(settings(), add('second'));
  expect(fixture.calls.slice(beforePublication).map(call => call.endpoint.split('/comments')[1])).toEqual([
    '?per_page=100&page=1', '?per_page=100&page=2', '', '?per_page=100&page=1', '?per_page=100&page=2',
  ]);
  expect(observed().requests.map(row => row.id)).toEqual(['first', 'second']);
  expect(fixture.calls.some(call => call.endpoint.includes('page=2'))).toBe(true);
  expect(issue().body).toBe(description);
});

it('recovers a delivery receipt on a closed issue without rewriting the description', () => {
  migrate();
  issue().state = 'closed';
  const description = issue().body;
  const commit = 'b'.repeat(40);
  const save = () => writeDeliveryState(settings(), description, state => {
    if (state.delivery) return false;
    state.delivery = { pr: 17, sha: candidateSha, mergeCommit: commit, at: bodyTime };
    return true;
  });
  expect(save()).toBeUndefined();
  expect(save()).toBeUndefined();
  expect(comments()).toHaveLength(2);
  expect(message(1)).toContain('Delivered: [PR #17]');
  expect(issue().body).toBe(description);
});

it('reports a missing merge identity without substituting the candidate head', () => {
  migrate();
  issue().state = 'closed';
  writeDeliveryState(settings(), issue().body, state => {
    state.delivery = { pr: 17, sha: candidateSha, at: bodyTime };
    return true;
  });
  expect(message(1)).toContain('\nMerge: unavailable\nIssue closed');
});

it('publishes the exact candidate, refuses a later stale result, and reconciles against the edited description', () => {
  migrate();
  const start = { projectId: 'example', issue: 8, command: 'task-start' };
  runTaskVerb(fixture.config, actors.implementer, start);
  const submission = { ...start, command: 'task-impl', pr: 17, summary: 'Scoped result' };
  runTaskVerb(fixture.config, actors.implementer, submission);
  const published = comments().find(comment => comment.body.startsWith('Ready for review:'))!;
  expect(published.body.split('\n\n')[0]).toBe(`Ready for review: [PR #17](${fixture.pull.html_url})\nHead: ${candidateSha.slice(0, 12)}`);
  const previous = observed().requirements.hash;
  issue().body += '\nEdited by the owner.';
  const changed = issue().body;
  const before = comments().length;
  expect(() => runTaskVerb(fixture.config, actors.implementer, { ...submission, summary: 'Different result' })).toThrow('TASK-IMPL refused: requirements changed');
  expect(comments()).toHaveLength(before);
  expect(projectTaskStatus(fixture.config.githubReadiness!, 8)).toMatchObject({ requirementsCurrent: false });
  runTaskVerb(fixture.config, actors.implementer, { ...start, command: 'task-reconcile' });
  expect(observed().progress?.requirementsHash).toBe(previous);
  expect(observed().requirements.hash).toBe(requirements(changed).hash);
  expect(comments().some(comment => comment.body.startsWith('Requirements reconciled: sha256:'))).toBe(true);
  expect(issue().body).toBe(changed);
});

it('keeps a result tied to its accepted digest when an edit lands during the first POST', () => {
  migrate();
  const accepted = observed().requirements.hash;
  fixture.hook(endpoint => {
    if (!endpoint.endsWith('/issues/8/comments')) return;
    issue().body += '\nConcurrent edit.';
    fixture.hook();
  });
  const request = { projectId: 'example', issue: 8, command: 'task-impl', pr: 17, summary: 'Racing result' };
  expect(() => runTaskVerb(fixture.config, actors.implementer, request)).toThrow('requirements/cycle are stale');
  expect(observed().progress?.requirementsHash).toBe(accepted);
  expect(projectTaskStatus(fixture.config.githubReadiness!, 8)).toMatchObject({
    requirementsCurrent: false, reported: { requirementsHash: accepted, requirementsCurrent: false },
  });
  expect(comments().some(comment => comment.body.startsWith('Ready for review:'))).toBe(false);
});

it('resumes a failed PR confirmation without announcing the same candidate a second time', () => {
  migrate();
  fixture.afterWrite(endpoint => {
    if (!endpoint.includes('/issues/comments/') || !comments().at(-1)?.body.startsWith('Ready for review:')) return;
    fixture.hook(next => {
      if (!next.endsWith('/pulls/17')) return;
      fixture.hook();
      throw new Error('PR confirmation response lost');
    });
  });
  const request = { projectId: 'example', issue: 8, command: 'task-impl', pr: 17, summary: 'Scoped result' };
  const submit = () => runTaskVerb(fixture.config, actors.implementer, request);
  expect(submit).toThrow('Publication pending');
  expect(comments().filter(comment => comment.body.startsWith('Ready for review:'))).toHaveLength(1);
  fixture.afterWrite();
  expect(submit()).toMatchObject({ command: 'task-impl', result: { status: 'published' } });
  expect(comments().filter(comment => comment.body.startsWith('Ready for review:'))).toHaveLength(1);
});

it('records release and reassignment without editing the description', () => {
  migrate();
  const body = issue().body;
  const first = observed();
  const release = { projectId: 'example', issue: 8, expectedVersion: first.version, requestId: 'release-cycle', action: 'release',
    assignmentId: first.assignment!.id, workCycle: 1, disposition: 'stopped', reason: 'Reassignment', reference: first.issue };
  updateGithubTask(fixture.config, actors.coordinator, release);
  expect(message(1)).toBe('Assignment released\n#8 is available for reassignment');
  const assignment = { projectId: 'example', issue: 8, expectedVersion: observed().version, requestId: 'assign-cycle', action: 'assign',
    targetId: 'new-cycle', targetOwner: 'worker-c2', targetRole: actors.implementer.role, targetSession: actors.implementer.sessionId,
    targetReference: 't3-thread://v2/environment/worker', scope: ['SCOPE'] };
  fixture.issueEdits({ lastEditedAt: bodyTime, userContentEdits: { nodes: [{ id: 'latest-edit', editedAt: bodyTime, deletedAt: null }] } });
  updateGithubTask(fixture.config, actors.coordinator, assignment);
  expect(message(3)).toBe(`Assigned to worker-c2\nRequirements: GitHub edit \`latest-edit\` (sha256:${first.requirements.hash.slice(0, 12)})`);
  expect(observed().assignment).toMatchObject({ id: 'new-cycle', workCycle: 2, active: true });
  expect(issue().body).toBe(body);
});

it('reviews the same candidate twice after a 42.8 KB requirements edit and keeps the prior review on its digest', () => {
  const { taskDefaults } = fixture.config.githubReadiness!;
  taskDefaults!.outcomes.push({ id: 'REVIEW', source: 'review', meaning: 'Independent review', next: 'Review', requiredForDelivery: true });
  migrate();
  const work = { projectId: 'example', issue: 8 };
  const owner = actors.implementer;
  issue().body += 'Ω'.repeat(21_400);
  fixture.issueEdits({ lastEditedAt: bodyTime, userContentEdits: null });
  runTaskVerb(fixture.config, owner, { ...work, command: 'task-reconcile' });
  const longDescription = issue().body;
  runTaskVerb(fixture.config, owner, { ...work, command: 'task-impl', pr: 17, summary: 'Large requirements result' });
  updateGithubTask(fixture.config, actors.coordinator, { ...work, action: 'assign-decision', purpose: 'review', requestId: 'assign-review',
    expectedVersion: observed().version, targetId: 'review assignment', targetRole: 'reviewer', targetOwner: 'rev-8',
    targetSession: actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/reviewer', scope: ['REVIEW'] });
  const review = { ...work, command: 'review', pr: 17, verdict: 'approve', notes: '## Checked\n\nVerified candidate.' };
  runTaskVerb(fixture.config, actors.reviewer, review);
  runTaskVerb(fixture.config, actors.reviewer, review);
  expect(observed().decisions).toHaveLength(1);
  expect(comments().filter(comment => comment.body.startsWith('Approved by rev-8:'))).toHaveLength(1);
  expect(fixture.comments.get(17)).toHaveLength(1);
  expect(issue().body).toBe(longDescription);
  issue().body += '\nRevised after review.';
  runTaskVerb(fixture.config, owner, { ...work, command: 'task-reconcile' });
  expect(comments().some(comment => comment.body.includes('\nPrevious review applies to the old revision'))).toBe(true);
  expect(projectTaskStatus(fixture.config.githubReadiness!, 8).decisions[0].decision).toBeNull();
});

it('keeps BODY authoritative when a conversion races with an edit and adopts the observed checkpoint on retry', () => {
  const original = issue().body;
  fixture.afterWrite(endpoint => {
    if (endpoint.endsWith('/comments')) issue().body += '\nConcurrent description edit.';
  });
  expect(migrate).toThrow('Issue changed during migration');
  expect(observed().assignment?.id).toBe('owned-work');
  expect(issueRecordGeneration(issue().body)).toBeNull();
  fixture.afterWrite();
  issue().body = original;
  expect(migrate()).toMatchObject({ changed: true });
  expect(comments()).toHaveLength(1);
});

it('refuses missing, conflicting, and mismatched trusted checkpoints without accepting malformed authority', () => {
  migrate();
  const generation = issueRecordGeneration(issue().body)!;
  const [checkpoint] = comments();
  const malformed = { ...issue(), body: issue().body.replace(generation, 'bad-anchor') };
  expect(() => issueProtocolState(settings(), malformed)).toThrow('Malformed or duplicate issue record anchors');
  expect(issueProtocolState(settings(), { ...issue(), body: null })).toBeNull();
  fixture.comments.set(8, []);
  expect(observed).toThrow('checkpoint unavailable');
  fixture.comments.set(8, [checkpoint, { ...checkpoint, id: 2 }]);
  expect(observed().assignment?.id).toBe('owned-work');
  const conflicting = checkpointRecord({ ...canonicalState(), version: 5 }, generation);
  comments().push({ ...checkpoint, id: 3, body: renderCommentRecord(conflicting, 'Different checkpoint') });
  expect(observed).toThrow('Conflicting canonical issue record checkpoint');
  const wrongIssue = checkpointRecord(canonicalState(12), generation);
  fixture.comments.set(8, [{ ...checkpoint, body: renderCommentRecord(wrongIssue, '') }]);
  expect(observed).toThrow('Canonical issue record names another issue');
  expect(() => publishIssueRecord(settings(), { ...wrongIssue, issue: 'https://github.com/other/repo/issues/8' })).toThrow('Issue record identity mismatch');
});

it('refuses a conflicting operation and requires an accepted comment in the POST readback', () => {
  migrate();
  const before = observed();
  const generation = issueRecordGeneration(issue().body)!;
  const set = (active: boolean) => transitionRecord(before, { ...before, assignment: { ...before.assignment!, active } }, generation);
  const release = set(false)!;
  expect(set(true)).toBeNull();
  fixture.afterWrite(() => { comments().pop(); });
  expect(() => publishIssueRecord(settings(), release)).toThrow('Issue comment readback mismatch');
  fixture.afterWrite();
  publishIssueRecord(settings(), release);
  const conflicting = { ...release, at: '2026-12-04T16:00:00Z' };
  expect(() => publishIssueRecord(settings(), conflicting)).toThrow('Issue records changed before submission');
});

it('refuses unsupported source state and detects a changed conversion readback', () => {
  expect(() => migrateIssueRecords(fixture.config, actors.coordinator, 11, 'comments')).toThrow('supported canonical issue records');
  fixture.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8')) issue().body += '\nDescription edited after migration.';
  });
  expect(migrate).toThrow('Issue record migration readback mismatch');
  const unconfigured = { ...fixture.config, githubReadiness: undefined };
  expect(() => migrateIssueRecords(unconfigured, actors.coordinator, 8, 'comments')).toThrow('no configured GitHub repository');
});

it('preserves the requirements digest when a person edits a section outside the task requirements', () => {
  const state = canonicalState();
  const requirementsBody = '## Problem / goal\n\nOriginal\n\n## In scope\n\nScope\n\n## Out of scope\n\nLimits\n\n## Acceptance criteria\n\nProof\n';
  const withNotes = requirementsBody + '\n## Operator notes\n\nOriginal annotation.';
  state.requirements = requirements(withNotes);
  fixture.setState(state, withNotes);
  migrate();
  issue().body = issue().body.replace('Original annotation.', 'Updated annotation.');
  const description = issue().body;
  runTaskVerb(fixture.config, actors.implementer, { projectId: 'example', issue: 8, command: 'task-start' });
  expect(projectTaskStatus(fixture.config.githubReadiness!, 8)).toMatchObject({ requirementsCurrent: true });
  expect(observed().requirements.hash).toBe(state.requirements.hash);
  expect(issue().body).toBe(description);
});
