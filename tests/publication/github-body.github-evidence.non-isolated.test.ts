import { expect, it } from 'vitest';
import * as ownerGithubBody from '../../src/publication/github-body.js';
import { actors, candidateSha, previousSha } from '../fixtures/fixture.js';
import { decided } from '../fixtures/github-body-fixture.js';
import { bodyTime, taskUrl } from '../fixtures/github-fixture.js';


it('requires current active independent assignment, role, exact SHA/cycle/scope and publication for decisions', () => {
  const accepted = (state: ReturnType<typeof decided> | null, roles: string[] | undefined = ['acceptor']) => ownerGithubBody.currentDecision(state, 'acceptance', 'SCOPE', candidateSha, roles);
  expect(accepted(decided())?.verdict).toBe('passed');
  expect(accepted(null)).toBeNull(); expect(ownerGithubBody.currentDecision(decided(), 'acceptance', 'SCOPE', candidateSha, undefined)).toBeNull();
  const mutations: ((s: ReturnType<typeof decided>) => void)[] = [
    s => { s.assignment = null; }, s => { s.assignment!.active = false; }, s => { s.requests = []; },
    s => { s.requests[0].id = 'foreign'; }, s => { s.requests[0].publication = null; },
    s => { s.requests[0].publication!.status = 'pending'; }, s => { s.requests[0].publication!.error = 'uncertain'; },
    s => { s.requests[0].publication!.sha = previousSha; }, s => { s.requests[0].publication!.workCycle = 2; },
    s => { s.decisions[0].requirementsHash = 'b'.repeat(64); }, s => { s.decisions[0].purpose = 'review'; },
    s => { s.decisions[0].sha = previousSha; }, s => { s.decisions[0].workCycle = 2; }, s => { s.decisions[0].scope = ['OTHER']; },
    s => { s.decisions[0].revokedAt = bodyTime; }, s => { s.decisions[0].role = 'foreign'; },
    s => { s.decisionAssignments = []; }, s => { s.decisionAssignments[0].active = false; },
    s => { s.decisionAssignments[0].role = 'reviewer'; }, s => { s.decisionAssignments[0].sessionId = 'other'; },
    s => { s.decisionAssignments[0].workCycle = 2; }, s => { s.decisionAssignments[0].scope = ['OTHER']; },
    s => { s.assignment!.sessionId = actors.acceptor.sessionId; },
  ];
  for (const change of mutations) { const state = decided(); change(state); expect(accepted(state)).toBeNull(); }
});


it('keeps worker results separate from acceptance and rejects stale/missing ownership and publication', () => {
  const fresh = () => { const state = decided(); state.requests[0].id = 'result'; state.progress = { requirementsHash: state.requirements.hash, sha: candidateSha, workCycle: 1,
    role: 'implementer', sessionId: actors.implementer.sessionId, assignmentId: 'owned-work', operationId: 'result',
    reason: 'Own result', next: 'Independent review', trigger: 'Review event', at: bodyTime, evidence: [taskUrl()], slices: [],
    outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Actual evidence linked', evidence: [taskUrl()] }] }; return state; };
  expect(ownerGithubBody.currentResult(fresh(), 'SCOPE', candidateSha)?.verdict).toBe('passed');
  expect(ownerGithubBody.currentResult(null, 'SCOPE', candidateSha)).toBeNull();
  const mutations: ((s: ReturnType<typeof fresh>) => void)[] = [
    s => { s.assignment = null; }, s => { s.assignment!.active = false; }, s => { s.progress = null; },
    s => { s.progress!.requirementsHash = 'b'.repeat(64); }, s => { s.progress!.sha = previousSha; }, s => { s.progress!.workCycle = 2; }, s => { s.progress!.assignmentId = 'foreign'; },
    s => { s.progress!.role = 'acceptor'; }, s => { s.progress!.sessionId = 'foreign'; }, s => { s.assignment!.scope = []; },
    s => { s.requests = []; }, s => { s.requests[0].publication = null; }, s => { s.requests[0].publication!.status = 'pending'; },
    s => { s.requests[0].publication!.error = 'failed'; }, s => { s.requests[0].publication!.sha = previousSha; },
    s => { s.requests[0].publication!.workCycle = 2; }, s => { s.progress!.outcomes = undefined; }, s => { s.progress!.outcomes![0].id = 'OTHER'; },
  ];
  for (const change of mutations) { const state = fresh(); change(state); expect(ownerGithubBody.currentResult(state, 'SCOPE', candidateSha)).toBeNull(); }
  const invalid = fresh(); invalid.progress!.outcomes![0].evidence = [];
  expect(() => ownerGithubBody.bodyStateSchema.parse(invalid)).toThrow('requires evidence');
  const duplicate = fresh();
  duplicate.progress!.slices = [{ issue: 12, phase: 'blocked', reason: 'Waiting', next: 'Retry', trigger: 'Event' },
    { issue: 12, phase: 'implementing', reason: 'Working', next: 'Report', trigger: 'Event' }];
  expect(() => ownerGithubBody.bodyStateSchema.parse(duplicate)).toThrow('Duplicate progress slice');
});
