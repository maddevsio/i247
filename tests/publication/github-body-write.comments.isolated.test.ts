import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { checkpointRequest, githubFixture, pendingPublicationState } from '../fixtures/github-fixture.js';
import { actors, previousSha } from '../fixtures/fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { checkpointRecord, renderCommentRecord, transitionRecord } from '../../src/publication/github-comment-record.js';
import { migrateIssueRecords } from '../../src/publication/github-issue-record-migration.js';
import { issueProtocolState, issueRecordAnchor, issueRecordGeneration, publishIssueRecord } from '../../src/publication/github-issue-records.js';
import { writeIssue } from '../../src/publication/github-body-write.js';
import type { BodyState } from '../../src/publication/github-body.js';
import { retirePublications } from '../../src/publication/publication-state.js';
import { requireImplementerSlot } from '../../src/task/task-capacity.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import * as githubTransport from '../../src/github/github-process.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

function fixture(initial?: BodyState) {
  vi.mocked(execFileSync).mockReset();
  const github = githubFixture();
  const settings = readinessForIssue(github.config.githubReadiness!, 8);
  const issue = github.issues.get(8)!;
  const endpoint = `repos/${settings.repository}/issues/8`;
  if (initial) github.setState(initial);
  const migrate = () => migrateIssueRecords(github.config, actors.coordinator, 8, 'comments');
  migrate();
  const rollback = () => migrateIssueRecords(github.config, actors.coordinator, 8, 'body');
  const state = () => issueProtocolState(settings, { ...issue })!;
  const checkpoint = (id: string) => {
    const input = checkpointRequest(state(), id);
    return () => updateGithubTask(github.config, actors.implementer, input);
  };
  return { github, settings, issue, endpoint, migrate, rollback, state, checkpoint };
}

function beforeWrite(endpoint: string, method: string, action: () => void) {
  const transport = githubTransport.githubExec;
  const interleave = vi.spyOn(githubTransport, 'githubExec').mockImplementation((command, args, options) => {
    if (args[1] === endpoint && args.includes(method)) {
      interleave.mockRestore();
      action();
    }
    return transport(command, args, options);
  });
}

it('avoids a no-op POST and refuses a pending write after an explicit storage change', () => {
  const f = fixture();
  const before = { ...f.issue };
  const state = issueProtocolState(f.settings, before)!;
  expect(writeIssue(f.endpoint, before, state, f.settings).body).toBe(before.body);
  expect(f.github.comments.get(8)).toHaveLength(1);
  f.issue.body = 'Issue storage was replaced';
  expect(() => writeIssue(f.endpoint, before, state, f.settings)).toThrow('Issue record storage changed');
});

it('reads a newer comment checkpoint and refuses to rewrite it', () => {
  const f = fixture(pendingPublicationState('future-pending'));
  const state = f.state();
  state.schemaVersion++;
  const generation = issueRecordGeneration(f.issue.body)!;
  const record = renderCommentRecord(checkpointRecord(state, generation), '');
  const [comment] = f.github.comments.get(8)! as { id: number; body: string }[];
  f.github.comments.set(8, [{ ...comment, body: record }]);
  expect(() => writeIssue(f.endpoint, f.issue, state, f.settings)).toThrow('metadata written by a newer factory');
  f.github.pull.head.sha = previousSha;
  expect(() => retirePublications(f.settings, 8)).toThrow('metadata written by a newer factory');
  expect(f.state().requests[0].publication?.status).toBe('pending');
  expect(f.github.comments.get(8)).toHaveLength(1);
});

it('rejects a review POST after release and admits a replacement after the response is lost', () => {
  const f = fixture();
  const settings = f.github.config.githubReadiness!;
  settings.taskDefaults!.outcomes.push({ id: 'REVIEW', source: 'review', meaning: 'Review', next: 'Review', requiredForDelivery: true });
  const input = { issue: 8, projectId: 'example' };
  const run = (command: string, role: keyof typeof actors, fields = {}) => runTaskVerb(f.github.config, actors[role], { ...input, command, ...fields });
  run('task-impl', 'implementer', { pr: 17, summary: 'Ready for inspection' });
  run('task-assign', 'coordinator', { targetRole: 'reviewer', targetSession: actors.reviewer.sessionId });
  const old = f.state().decisionAssignments[0];
  beforeWrite(f.endpoint + '/comments', 'POST', () => {
    run('task-release', 'coordinator', { targetRole: 'reviewer' });
    f.github.afterWrite(() => { throw new Error('Review POST response lost'); });
  });
  expect(() => run('review', 'reviewer', { pr: 17, verdict: 'approve', notes: 'Verified the candidate.' })).toThrow('Canonical write failed or uncertain');
  f.github.afterWrite();
  expect(f.state()).toMatchObject({ decisions: [], decisionAssignments: [{ id: old.id, active: false }] });
  expect(f.state().requests.some(request => request.publication?.status === 'pending')).toBe(false);
  run('task-assign', 'coordinator', { targetRole: 'reviewer', targetSession: 'replacement-reviewer' });
  expect(f.state().decisionAssignments.at(-1)).toMatchObject({ sessionId: 'replacement-reviewer', active: true });
});

it('keeps a rejected release invisible when another assignment change wins before the POST', () => {
  const f = fixture();
  const before = f.state();
  const after = structuredClone(before);
  after.assignment!.owner = 'concurrent-owner';
  const generation = issueRecordGeneration(f.issue.body)!;
  beforeWrite(f.endpoint + '/comments', 'POST', () => {
    publishIssueRecord(f.settings, transitionRecord(before, after, generation)!);
  });
  const release = { command: 'task-release', issue: 8, projectId: 'example', targetRole: 'implementer' };
  expect(() => runTaskVerb(f.github.config, actors.coordinator, release)).toThrow('Issue comment readback mismatch');
  expect(f.state().assignment).toMatchObject({ active: true, owner: 'concurrent-owner' });
  const comments = f.github.comments.get(8)! as { body: string }[];
  expect(comments.every(comment => comment.body.startsWith('<!--'))).toBe(true);
});

it.each(['lost POST', 'wrong PATCH id', 'wrong PATCH body'])('reveals one accepted notice when retrying after %s', failure => {
  const f = fixture();
  const before = f.state();
  const after = structuredClone(before);
  after.assignment!.active = false;
  const generation = issueRecordGeneration(f.issue.body)!;
  const transition = transitionRecord(before, after, generation)!;
  const release = () => publishIssueRecord(f.settings, transition, 'Assignment released');
  const transport = githubTransport.githubExec;
  const write = vi.spyOn(githubTransport, 'githubExec').mockImplementation((command, args, options) => {
    const result = transport(command, args, options);
    if (failure === 'lost POST' && args[1] === f.endpoint + '/comments' && args.includes('POST')) throw new Error('Lost response');
    if (!args[1].includes('/issues/comments/')) return result;
    const confirmed = JSON.parse(String(result)) as { id: number; body: string };
    return JSON.stringify(failure === 'wrong PATCH body' ? { ...confirmed, body: 'Unexpected response' } : { ...confirmed, id: 100 });
  });
  try { expect(release).toThrow(failure === 'lost POST' ? 'Lost response' : 'Issue notice readback mismatch'); }
  finally { write.mockRestore(); }
  expect(f.state().assignment?.active).toBe(false);
  release();
  const comments = f.github.comments.get(8)! as { body: string }[];
  expect(comments).toHaveLength(2);
  expect(comments[1].body.split('\n')[0]).toBe('Assignment released');
});

it('retires a pending publication when the PR head changes without patching the description', () => {
  const f = fixture(pendingPublicationState('pending-result'));
  const description = f.issue.body;
  f.github.pull.head.sha = previousSha;
  expect(retirePublications(f.settings, 8)).toBe(true);
  expect(issueProtocolState(f.settings, f.issue)?.requests[0].publication?.status).toBe('superseded');
  expect(f.issue.body).toBe(description);
});

it('retires a pending comment-backed publication when its requirements disappear', () => {
  const f = fixture(pendingPublicationState('pending-result'));
  expect(retirePublications(f.settings, 8)).toBe(false);
  expect(f.state().requests[0].publication?.status).toBe('pending');
  f.issue.body = issueRecordAnchor(issueRecordGeneration(f.issue.body)!) + '\n';
  const description = f.issue.body;
  const firstCall = f.github.calls.length;

  expect(retirePublications(f.settings, 8)).toBe(true);
  expect(f.state()).toMatchObject({
    assignment: { id: 'owned-work', active: true },
    requests: [{ id: 'pending-result', publication: { status: 'superseded' } }],
  });
  expect(f.github.calls.slice(firstCall).some(call => call.endpoint.endsWith('/pulls/17'))).toBe(false);
  expect(f.issue.body).toBe(description);
});

it('counts an active comment-backed assignment against shared capacity across templates', () => {
  const f = fixture();
  f.issue.labels = [{ name: 'waiting' }];
  f.github.config.tasks.maxActive = 1;
  f.settings.taskSections = ['Результат', 'Контекст', 'Критерии', 'Проверка'];
  expect(() => requireImplementerSlot(f.github.config, f.settings)).toThrow('Implementer slots full');
});

it('rolls back with a checkpoint acknowledged between the initial read and the seal POST', () => {
  const f = fixture();
  const checkpoint = f.checkpoint('acknowledged-during-rollback');
  beforeWrite(f.endpoint + '/comments', 'POST', () => expect(checkpoint()).toMatchObject({ status: 'recorded' }));
  expect(f.rollback()).toMatchObject({ changed: true });
  expect(issueRecordGeneration(f.issue.body)).toBeNull();
  expect(f.github.state().requests).toMatchObject([{ id: 'acknowledged-during-rollback', command: { exit: 0 } }]);
  expect(f.rollback()).toMatchObject({ changed: false });
});

it('refuses a late checkpoint during rollback and can resume comments after an interrupted switch', () => {
  const f = fixture();
  const checkpoint = f.checkpoint('after-seal');
  beforeWrite(f.endpoint, 'PATCH', () => {
    expect(checkpoint).toThrow('sealed for BODY rollback');
    throw new Error('Rollback PATCH interrupted');
  });
  expect(f.rollback).toThrow('Rollback PATCH interrupted');
  const generation = issueRecordGeneration(f.issue.body)!;
  const comments = f.github.comments.get(8)! as { id: number; body: string }[];
  const seal = comments.at(-1)!;
  const staleResume = renderCommentRecord({ issue: f.issue.html_url, generation, kind: 'storage', previous: 0, sealed: false }, '');
  comments.push({ ...seal, id: seal.id + 1, body: staleResume });
  expect(checkpoint).toThrow('sealed for BODY rollback');
  expect(f.migrate()).toMatchObject({ changed: true, mode: 'comments' });
  expect(checkpoint()).toMatchObject({ status: 'recorded' });
  expect(f.rollback()).toMatchObject({ changed: true });
  expect(f.github.state().requests).toMatchObject([{ id: 'after-seal', command: { exit: 0 } }]);
});

it('retries a sealed rollback and rejects a POST that had already passed its comment preflight', () => {
  const f = fixture();
  const checkpoint = f.checkpoint('in-flight-at-seal');
  beforeWrite(f.endpoint + '/comments', 'POST', () => {
    beforeWrite(f.endpoint, 'PATCH', () => { throw new Error('Rollback PATCH interrupted'); });
    expect(f.rollback).toThrow('Rollback PATCH interrupted');
  });
  expect(checkpoint).toThrow('Issue comment readback mismatch');
  expect(f.state().requests).toEqual([]);
  expect(f.rollback()).toMatchObject({ changed: true });
  expect(f.github.state().requests).toEqual([]);
});

it('refuses the losing reviewer assignment when both coordinators observed the same version', () => {
  const f = fixture();
  const state = f.state();
  const assign = { projectId: 'example', issue: 8, expectedVersion: state.version, action: 'assign-decision', purpose: 'review',
    requestId: 'second-review', targetId: 'second', targetOwner: 'reviewer-second', targetRole: 'reviewer',
    targetSession: actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/reviewer', scope: ['SCOPE'] };
  const clock = () => {
    expect(updateGithubTask(f.github.config, actors.coordinator, { ...assign, requestId: 'first-review', targetId: 'first', targetOwner: 'reviewer-first' }))
      .toMatchObject({ status: 'recorded' });
    return new Date(state.updatedAt);
  };
  expect(() => updateGithubTask(f.github.config, actors.coordinator, assign, clock)).toThrow('Issue records changed before submission');
  const current = f.state();
  expect(current.decisionAssignments).toMatchObject([{ id: 'first', active: true }]);
  expect(current.requests).toMatchObject([{ id: 'first-review', command: { exit: 0 } }]);
});
