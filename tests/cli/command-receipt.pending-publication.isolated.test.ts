import { execFileSync } from 'node:child_process';
import { withGithubApp } from "../../src/github/accounting.js";
import { afterIssueFactsSaved } from '../fixtures/github-update/issue-installation.js';
import { commandReceipt, finishCommand, refuseUnfinishedCommand } from '../../src/cli/command-receipt.js';
import { expect, it, vi } from 'vitest';
import { refusePendingPublication } from '../../src/publication/github-body.js';
import { retirePublications, supersedePublications } from '../../src/publication/state.js';
import { canonicalState, githubFixture, newFixtureBot, pendingPublicationState } from '../fixtures/github-fixture.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import { actors, candidateSha } from '../fixtures/fixture.js';

it('identifies the decision owner and distinguishes an exact retry from a new request', () => {
  const state = canonicalState();
  refusePendingPublication(null);
  refusePendingPublication(state);
  state.decisionAssignments.push({ ...state.assignment!, id: 'review-assignment', role: 'reviewer', sessionId: actors.reviewer.sessionId });
  state.decisions.push({ id: 'review', assignmentId: 'review-assignment', purpose: 'review', role: 'reviewer', sessionId: actors.reviewer.sessionId,
    pr: 17, sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed',
    evidence: [state.issue], reason: 'Reviewed', at: state.updatedAt, revokedAt: null });
  state.requests.push({ id: 'review', digest: 'a'.repeat(64), publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null } });
  expect(() => refusePendingPublication(state, 'other')).toThrow(/review.*reviewer/);
  refusePendingPublication(state, 'review');
  state.requests[0].id = 'comment-review';
  expect(() => refusePendingPublication(state)).toThrow(/comment-review.*reviewer/);
  state.requests[0].publication!.status = 'published';
  refusePendingPublication(state);
});

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

it('uses one native PR observation for multiple pending receipts on the same PR', () => {
  const f = githubFixture();
  const state = canonicalState();
  state.requests = ['decision', 'comment-decision'].map(id => ({ id, digest: 'a'.repeat(64),
    publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null } }));
  f.pull.state = 'closed';
  supersedePublications(f.config.githubReadiness!, state);
  expect(state.requests.map(r => r.publication!.status)).toEqual(['superseded', 'superseded']);
  expect(f.calls.filter(c => c.endpoint.endsWith('/pulls/17'))).toHaveLength(1);
});

it.each(['preflight', 'after commit'])('refuses uncertain retirement at %s and preserves the explicit retry boundary', failure => {
  const f = githubFixture();
  const state = pendingPublicationState('old');
  f.setState(state); f.pull.state = 'closed';
  if (failure === 'preflight') {
    let reads = 0;
    f.hook((endpoint, patch) => {
      if (!patch && endpoint.endsWith('/issues/8') && ++reads === 2) f.issues.get(8)!.body += 'Concurrent edit';
    });
  } else afterIssueFactsSaved(() => { throw new Error('Retirement response unavailable'); });
  const retire = () => retirePublications(readinessForIssue(f.config.githubReadiness!, 8), 8);
  expect(retire).toThrow(failure === 'preflight' ? 'Issue changed before retirement' : 'Retirement response unavailable');
  expect(f.state().requests[0].publication?.status).toBe(failure === 'preflight' ? 'pending' : 'superseded');
  if (failure === 'after commit') expect(retire()).toBe(false);
});

it('retires stale receipts from other PRs and treats a removed Issue description as unknown', () => {
  const f = githubFixture();
  const settings = readinessForIssue(f.config.githubReadiness!, 8);
  const state = pendingPublicationState('old');
  f.setState(state);
  f.pull.state = 'closed';
  const observation = { ...f.pull, number: 18, state: 'open' };
  expect(retirePublications(settings, 8, false, undefined, observation)).toBe(true);
  expect(f.calls.filter(call => call.endpoint.endsWith('/pulls/17'))).toHaveLength(1);
  expect(f.state().requests[0].publication?.status).toBe('superseded');

  f.setState(state);
  Object.assign(f.issues.get(8)!, { body: null });
  expect(retirePublications(settings, 8)).toBe(true);
  expect(f.state().requests[0].publication?.status).toBe('superseded');
  expect(f.issues.get(8)!.body).toBeNull();
});

it('uses trusted actor identity for unfinished commands and permits finished or superseded history', () => {
  refuseUnfinishedCommand(null, actors.implementer);
  const state = canonicalState();
  const receipt = commandReceipt(actors.implementer, { verb: 'task-start', issue: 8, pr: null, head: null, alias: 'implementer-8', recovery: 'Retry original start' }, {}, state.updatedAt);
  state.requests.push(receipt);
  refuseUnfinishedCommand(state, actors.implementer);
  expect(() => refuseUnfinishedCommand(state, { ...actors.implementer, role: 'reviewer' })).toThrow('wait for implementer-8 task-start');
  expect(() => refuseUnfinishedCommand(state, { ...actors.implementer, sessionId: 'another' })).toThrow('to finish');
  finishCommand(receipt, state.updatedAt, 0);
  refuseUnfinishedCommand(state, actors.coordinator);
  receipt.command!.finishedAt = null;
  receipt.publication = { pr: 17, sha: candidateSha, workCycle: 1, status: 'superseded', error: null };
  refuseUnfinishedCommand(state, actors.coordinator);
});

it('keeps pending writes with their GitHub identity and accepts completed history after handoff', () => {
  const f = githubFixture();
  const state = canonicalState();
  const writer = newFixtureBot();
  const receipt = withGithubApp(writer, () => commandReceipt(actors.implementer, {
    verb: 'task-impl', issue: 8, pr: 17, head: candidateSha, alias: 'implementer-8', recovery: 'Retry original result',
  }, {}, state.updatedAt));
  receipt.publication = { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null };
  state.requests.push(receipt);
  expect(() => refusePendingPublication(state, receipt.id)).toThrow('different GitHub identity');
  expect(() => refuseUnfinishedCommand(state, actors.implementer)).toThrow('different GitHub identity');
  f.setState(state);
  f.pull.state = 'closed';
  const transport = vi.mocked(execFileSync);
  const callStart = transport.mock.calls.length;
  withGithubApp(writer, () => {
    refusePendingPublication(state, receipt.id);
    expect(retirePublications(readinessForIssue(f.config.githubReadiness!, 8), 8)).toBe(true);
  });
  const githubCalls = transport.mock.calls.slice(callStart).filter(([command]) => command === 'gh');
  expect(githubCalls.some(([, args]) => args?.[1]?.endsWith('/pulls/17'))).toBe(true);
  for (const [, , options] of githubCalls) expect(options?.env?.GH_TOKEN).toBe(writer.token);
  expect(f.state().requests.find(request => request.id === receipt.id)?.publication?.status).toBe('superseded');
  receipt.publication.status = 'published';
  finishCommand(receipt, state.updatedAt, 0);
  refusePendingPublication(state, undefined, actors.implementer);
  expect(receipt.command?.githubWriter).toBe(writer.login);
});
