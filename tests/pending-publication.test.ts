import { expect, it, vi } from 'vitest';
import { refusePendingPublication } from '../src/github-body.js';
import { retirePublications, supersedePublications } from '../src/publication-state.js';
import { canonicalState, githubFixture, pendingPublicationState } from './github-fixture.js';
import { readinessForIssue } from '../src/pr-observation.js';
import { actors, candidateSha } from './fixture.js';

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
  supersedePublications(f.config.projects.sample.githubReadiness!, state);
  expect(state.requests.map(r => r.publication!.status)).toEqual(['superseded', 'superseded']);
  expect(f.calls.filter(c => c.endpoint.endsWith('/pulls/17'))).toHaveLength(1);
});

it.each(['preflight', 'readback'])('refuses uncertain retirement at %s and preserves the explicit retry boundary', failure => {
  const f = githubFixture();
  const state = pendingPublicationState('old');
  f.setState(state); f.pull.state = 'closed';
  if (failure === 'preflight') {
    let reads = 0;
    f.hook((endpoint, patch) => {
      if (!patch && endpoint.endsWith('/issues/8') && ++reads === 2) f.issues.get(8)!.body += 'Concurrent edit';
    });
  } else f.afterWrite(endpoint => { if (endpoint.endsWith('/issues/8')) f.issues.get(8)!.body += 'Uncertain edit'; });
  expect(() => retirePublications(readinessForIssue(f.config.projects.sample.githubReadiness!, 8), 8)).toThrow(failure === 'preflight' ? 'Issue changed before retirement' : 'Retirement readback mismatch');
});
