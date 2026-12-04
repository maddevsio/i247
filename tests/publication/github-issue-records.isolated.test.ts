import { execFileSync } from 'node:child_process';
import { beforeEach, expect, it, vi } from 'vitest';
import { parseIssueEvent } from '../../src/publication/github-issue-event.js';
import { finishGithubCommand } from '../../src/publication/github-command.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { updateGithubTask } from '../../src/task/github-update.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { bodyTime, canonicalState, canonicalText, githubFixture } from '../fixtures/github-fixture.js';
import { afterIssueFactsSaved } from '../fixtures/github-update/issue-installation.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let fixture: ReturnType<typeof githubFixture>;
const issue = () => fixture.issues.get(8)!;
const work = { projectId: 'example', issue: 8 };
const submission = { ...work, command: 'task-impl', pr: 17, summary: 'Scoped result' };
const start = { ...work, command: 'task-start' };
const reconcile = { ...work, command: 'task-reconcile' };
const timeline = () => (fixture.comments.get(8) ?? []) as { body: string }[];
const events = () => timeline().map(comment => parseIssueEvent(comment.body));
const status = () => fixture.run(() => projectTaskStatus(fixture.config.githubReadiness!, 8));
beforeEach(() => {
  vi.mocked(execFileSync).mockReset();
  fixture = githubFixture();
  fixture.setState(canonicalState(), canonicalText);
});

it('keeps start quiet, verifies the exact candidate, and recovers a lost event response', () => {
  runTaskVerb(fixture.config, actors.implementer, start);
  expect(timeline()).toHaveLength(0);
  fixture.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8/comments')) throw new Error('Issue event POST response lost');
  });
  const submit = () => runTaskVerb(fixture.config, actors.implementer, submission);
  expect(submit).toThrow('Issue event POST response lost');
  const first = events();
  expect(first).toMatchObject([{ event: 'ready_for_review', data: { pr: 17, head: candidateSha } }]);
  fixture.afterWrite();
  expect(submit()).toMatchObject({ command: 'task-impl', result: { status: 'published' } });
  expect(events()).toEqual(first);
  expect(status()).toMatchObject({ owner: 'worker', candidate: candidateSha, requirementsCurrent: true });
  expect(issue().body).toBe(canonicalText);
});

it('confirms the same submitted event when PR prose is absent on final readback', () => {
  fixture.afterWrite(endpoint => {
    if (endpoint.endsWith('/issues/8/comments')) throw new Error('Issue event response lost');
  });
  expect(() => runTaskVerb(fixture.config, actors.implementer, submission)).toThrow('Issue event response lost');
  const { id } = fixture.state().requests.at(-1)!;
  fixture.afterWrite();
  Object.assign(fixture.pull, { body: null });
  const config = readinessForIssue(fixture.config.githubReadiness!, 8);
  finishGithubCommand(config, id);
  expect(events()).toMatchObject([{ event: 'ready_for_review', data: { head: candidateSha } }]);
  expect(fixture.state().requests.at(-1)?.command?.exit).toBe(0);
});

it('refuses a stale submission and reconciles accepted requirements without editing Issue text', () => {
  const original = fixture.state().requirements.hash;
  issue().body += '\nEdited by the owner.';
  const changed = issue().body;
  expect(() => runTaskVerb(fixture.config, actors.implementer, submission)).toThrow('TASK-IMPL refused: requirements changed');
  expect(timeline()).toHaveLength(0);
  expect(status().requirementsCurrent).toBe(false);
  runTaskVerb(fixture.config, actors.implementer, reconcile);
  expect(events()).toMatchObject([{ event: 'reconciled', data: { from: { sha256: original }, to: { sha256: fixture.state().requirements.hash } } }]);
  expect(status().requirementsCurrent).toBe(true);
  expect(issue().body).toBe(changed);
  const same = { ...work, action: 'reconcile', expectedVersion: fixture.state().version, requestId: 'already-accepted' };
  expect(() => updateGithubTask(fixture.config, actors.implementer, same)).toThrow('Requirements have not changed');
  expect(timeline()).toHaveLength(1);
});

it('records release and reassignment with an observed edit identity', () => {
  const first = fixture.state();
  const release = { ...work, expectedVersion: first.version, requestId: 'release-cycle', action: 'release',
    assignmentId: first.assignment!.id, workCycle: 1, disposition: 'stopped', reason: 'Reassignment', reference: first.issue };
  updateGithubTask(fixture.config, actors.coordinator, release);
  const assignment = { ...work, expectedVersion: fixture.state().version, requestId: 'assign-cycle', action: 'assign',
    targetId: 'new-cycle', targetOwner: 'worker-c2', targetRole: actors.implementer.role, targetSession: actors.implementer.sessionId,
    targetReference: 't3-thread://v2/environment/worker', scope: ['SCOPE'] };
  fixture.issueEdits({ lastEditedAt: bodyTime, userContentEdits: { nodes: [{ id: 'latest-edit', editedAt: bodyTime, deletedAt: null }] } });
  updateGithubTask(fixture.config, actors.coordinator, assignment);
  expect(events()).toMatchObject([{ event: 'released' }, { event: 'assigned', data: {
    owner: 'worker-c2', revision: { sha256: first.requirements.hash, editId: 'latest-edit' },
  } }]);
  expect(fixture.state().assignment).toMatchObject({ id: 'new-cycle', workCycle: 2, active: true });
  expect(issue().body).toBe(canonicalText);
  issue().body += '\nA subsequent edit.';
  expect(() => runTaskVerb(fixture.config, actors.implementer, submission)).toThrow('GitHub edit `latest-edit`');
  expect(timeline()).toHaveLength(2);
});

it.each(['deleted edit', 'different issue'])('uses digest fallback for %s in the GitHub edit response', problem => {
  const state = fixture.state();
  state.requirements.editId = 'previous-edit';
  fixture.setState(state);
  issue().body += '\nCurrent requirements.';
  const editedAt = '2026-12-04T19:15:00Z';
  fixture.issueEdits({ number: problem === 'different issue' ? 11 : 8, lastEditedAt: editedAt, userContentEdits: { nodes: [
    { id: 'previous-edit', editedAt: bodyTime, deletedAt: editedAt },
    { id: 'current-edit', editedAt, deletedAt: problem === 'deleted edit' ? editedAt : null },
  ] } });
  runTaskVerb(fixture.config, actors.implementer, reconcile);
  expect(events()[0]).toMatchObject({ event: 'reconciled', data: { from: { editId: 'previous-edit' }, to: { sha256: fixture.state().requirements.hash } } });
  expect(events()[0]?.data).not.toHaveProperty('to.editId');
  expect(timeline()[0].body).toContain('The previous and accepted revisions could not be located');
  expect(timeline()[0].body).not.toContain('open **Edited**');
});

function assignReviewer() {
  updateGithubTask(fixture.config, actors.coordinator, { ...work, action: 'assign-decision', purpose: 'review', requestId: 'assign-review',
    expectedVersion: fixture.state().version, targetId: 'review assignment', targetRole: 'reviewer', targetOwner: 'rev-8',
    targetSession: actors.reviewer.sessionId, targetReference: 't3-thread://v2/environment/reviewer', scope: ['REVIEW'] });
}

function requireReview() {
  const { taskDefaults } = fixture.config.githubReadiness!;
  taskDefaults!.outcomes.push({ id: 'REVIEW', source: 'review', meaning: 'Independent review', next: 'Review', requiredForDelivery: true });
}

it('links a short reason from the accepted review without retaining a second copy', () => {
  requireReview();
  runTaskVerb(fixture.config, actors.implementer, submission);
  assignReviewer();
  const notes = 'The first-task example fails validation.';
  const review = { ...work, command: 'review', pr: 17, verdict: 'changes', notes };
  runTaskVerb(fixture.config, actors.reviewer, review);
  runTaskVerb(fixture.config, actors.reviewer, review);
  expect(timeline().at(-1)?.body).toContain(`[${notes}](https://github.com/maddevsio/i247/pull/17#issuecomment-1)`);
  expect(events().filter(event => event?.event === 'changes_requested')).toHaveLength(1);
  expect(JSON.stringify(fixture.state())).not.toContain(notes);
});

it('links one exact PR approval after repeated review of a 42.8 KB requirements edit', () => {
  requireReview();
  issue().body += 'Ω'.repeat(21_400);
  const longDescription = issue().body;
  fixture.issueEdits({ lastEditedAt: bodyTime, userContentEdits: null });
  runTaskVerb(fixture.config, actors.implementer, reconcile);
  runTaskVerb(fixture.config, actors.implementer, submission);
  assignReviewer();
  const review = { ...work, command: 'review', pr: 17, verdict: 'approve', notes: '## Checked\n\nVerified candidate.' };
  runTaskVerb(fixture.config, actors.reviewer, review);
  runTaskVerb(fixture.config, actors.reviewer, review);
  expect(fixture.state().decisions).toHaveLength(1);
  expect(events().filter(event => event?.event === 'approved')).toMatchObject([{ event: 'approved', data: {
    pr: 17, head: candidateSha, decision: { commentId: 1 },
  } }]);
  expect(fixture.comments.get(17)).toHaveLength(1);
  expect(issue().body).toBe(longDescription);
  issue().body += '\nRevised after review.';
  runTaskVerb(fixture.config, actors.implementer, reconcile);
  expect(timeline().at(-1)?.body).toContain('The previous review applies to the old revision.');
  expect(status().decisions[0].decision).toBeNull();
});

it('waits for PR publication confirmation before posting an Issue event', () => {
  const submit = () => runTaskVerb(fixture.config, actors.implementer, submission);
  fixture.afterWrite(endpoint => {
    if (endpoint.endsWith('/pulls/17')) throw new Error('PR publication response lost');
  });
  expect(submit).toThrow('Publication pending');
  expect(timeline()).toHaveLength(0);
  expect(fixture.state().requests.at(-1)?.publication?.status).toBe('pending');
  fixture.afterWrite();
  expect(submit()).toMatchObject({ result: { status: 'published' } });
  expect(events()).toMatchObject([{ event: 'ready_for_review', data: { pr: 17, head: candidateSha } }]);
});

it('keeps an edited requirement from presenting an old submission as current', () => {
  const accepted = fixture.state().requirements.hash;
  fixture.afterWrite(endpoint => {
    if (!endpoint.endsWith('/pulls/17')) return;
    fixture.afterWrite();
    issue().body += '\nConcurrent requirements edit.';
  });
  expect(() => runTaskVerb(fixture.config, actors.implementer, submission)).toThrow('Issue changed before write');
  expect(timeline()).toHaveLength(0);
  expect(fixture.state().progress?.requirementsHash).toBe(accepted);
  expect(status().requirementsCurrent).toBe(false);
});

it.each(['requirements', 'head'])('refuses an Issue event when the %s changes after accepted PR publication', field => {
  afterIssueFactsSaved(state => {
    if (state.requests.at(-1)?.publication?.status !== 'published') return;
    if (field === 'requirements') issue().body += '\nRequirements changed after acceptance.';
    else fixture.pull.head.sha = 'e'.repeat(40);
  });
  const refusal = field === 'head' ? 'Confirmed candidate changed' : 'changed before the Issue outcome was confirmed';
  expect(() => runTaskVerb(fixture.config, actors.implementer, submission)).toThrow(refusal);
  expect(timeline()).toHaveLength(0);
  expect(fixture.state().requests.at(-1)?.command?.finishedAt).toBeNull();
});

it('completes an interrupted decision-comment link without repeating the PR comment or Issue event', () => {
  requireReview();
  runTaskVerb(fixture.config, actors.implementer, submission);
  assignReviewer();
  const review = () => runTaskVerb(fixture.config, actors.reviewer,
    { ...work, command: 'review', pr: 17, verdict: 'approve', notes: 'Verified the exact candidate.' });
  const interrupted = afterIssueFactsSaved(state => {
    if (state.requests.some(receipt => receipt.id.startsWith('comment-') && receipt.publication?.status === 'pending')) {
      throw new Error('Link response unavailable');
    }
  });
  expect(review).toThrow('Canonical write failed or uncertain');
  expect(fixture.comments.get(17)).toHaveLength(1);
  expect(events().filter(event => event?.event === 'approved')).toHaveLength(0);
  interrupted.mockRestore();
  expect(review()).toMatchObject({ command: 'review', result: { status: 'published' } });
  expect(fixture.comments.get(17)).toHaveLength(1);
  expect(events().filter(event => event?.event === 'approved')).toHaveLength(1);
});
