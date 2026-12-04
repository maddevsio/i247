import { commandReceipt, finishCommand } from '../../src/cli/command-receipt.js';

import { describe, expect, it } from 'vitest';

import { boundHistory } from '../../src/publication/github-history.js';

import { currentDecision, type BodyState } from '../../src/publication/github-body.js';
import { replaceBodyState, readBodyState } from '../fixtures/github-update/legacy-issue-body.js';

import { canonicalState, canonicalText, bodyTime, taskUrl } from '../fixtures/github-fixture.js';

import { candidateSha, previousSha } from '../fixtures/fixture.js';

import { VerbRefusal } from '../../src/model/verb-refusal.js';

const request = (id: string, status?: 'pending' | 'published' | 'superseded'): BodyState['requests'][number] => ({ id, digest: 'a'.repeat(64),
  publication: status ? { pr: 17, sha: candidateSha, workCycle: 1, status, error: null } : null });

const assignment = (id: string, active = false) => ({ ...canonicalState().assignment!, id, active, role: 'reviewer', sessionId: 'reviewer' });

const decision = (id: string, assignmentId = 'review') : BodyState['decisions'][number] => ({ id, assignmentId, pr: 17, purpose: 'review', role: 'reviewer', sessionId: 'reviewer',
  sha: candidateSha, requirementsHash: canonicalState().requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Independent proof', at: bodyTime, revokedAt: null });

const execution = (assignmentId: string): NonNullable<BodyState['execution']> => ({ assignmentId, workCycle: 1, input: null, output: null, resources: null,
  checkpointDue: null, wait: null, next: null, startedAt: null, progressedAt: null, progress: null });
describe('bounded metadata history', () => {
  receiptRetentionCases();
  assignmentHistoryCases();
  decisionReferenceCases();
});

it('prunes the oldest eligible entry across every history array under byte pressure', () => {
  const state = canonicalState();
  const time = (day: number) => `2020-01-0${day}T00:00:00.000Z`;
  state.executionHistory = [{ ...execution('ancient'), startedAt: time(1) }];
  state.requirementsHistory = [{ requirements: { ...state.requirements, hash: 'b'.repeat(64) }, reference: taskUrl(), at: time(2) }];
  state.assignmentHistory = [{ assignment: { ...assignment('released'), at: time(3) }, binding: null, progress: null, disposition: 'stopped', reason: 'Released', reference: taskUrl(), at: time(3) }];
  state.decisions = [{ ...decision('old', 'inactive'), sha: previousSha, revokedAt: bodyTime, at: time(4) }];
  state.decisionAssignments = [{ ...assignment('inactive'), at: time(6) }];
  const completed = commandReceipt({ role: 'implementer', sessionId: 'worker' }, { verb: 'task-start', issue: 8, pr: null, head: null, alias: 'implementer-8', recovery: 'Original request' }, {}, time(5));
  finishCommand(completed, time(5), 0);
  state.requests = [completed, request('current', 'pending')];
  const prune = () => boundHistory(state, 'current', new Map([[17, candidateSha]]), true);
  expect(prune()).toBe(true); expect(state.executionHistory).toEqual([]);
  expect(prune()).toBe(true); expect(state.requirementsHistory).toEqual([]);
  expect(prune()).toBe(true); expect(state.assignmentHistory).toEqual([]);
  expect(prune()).toBe(true); expect(state.decisions).toEqual([]);
  expect(prune()).toBe(true); expect(state.requests.map(r => r.id)).toEqual(['current']);
  expect(prune()).toBe(true); expect(state.decisionAssignments).toEqual([]);
  expect(prune()).toBe(false);
});
function receiptRetentionCases() {

  it('handles the #118 shape: thirty mixed receipts, six assignments/decisions and current progress', () => {
    const state = canonicalState();
    state.decisionAssignments = Array.from({ length: 6 }, (_, i) => assignment(`review-${i}`, i === 5));
    state.decisions = state.decisionAssignments.map((a, i) => decision(`decision-${i}`, a.id));
    state.requests = [request('oldest'), ...state.decisions.map(d => request(d.id, 'published')),
      ...Array.from({ length: 23 }, (_, i) => request(`history-${i}`, i % 2 ? 'superseded' : 'published'))];
    state.progress = { sha: candidateSha, assignmentId: state.assignment!.id, operationId: 'history-0', reason: 'Owner result', next: 'Review', trigger: 'Review', evidence: [], slices: [], at: bodyTime };
    state.requests.push(request('next', 'pending'));
    const body = replaceBodyState(canonicalText, state);
    const saved = readBodyState(body, state.issue)!;
    expect(saved.requests).toHaveLength(30);
    expect(saved.requests.some(r => r.id === 'oldest')).toBe(false);
    expect(saved.requests.some(r => r.id === 'history-0')).toBe(true);
    expect(currentDecision(saved, 'review', 'SCOPE', candidateSha, ['reviewer'])?.id).toBe('decision-5');
  });

  it('keeps pending requests from every cycle, explicit current requests, and current evidence', () => {
    const state = canonicalState();
    state.requests = [request('pending', 'pending'), request('writing'), request('old', 'superseded'),
      ...Array.from({ length: 28 }, (_, i) => request(`published-${i}`, 'published'))];
    state.requests[0].publication!.workCycle = 9;
    boundHistory(state, 'writing');
    expect(state.requests.slice(0, 3).map(r => r.id)).toEqual(['pending', 'writing', 'published-0']);
    const empty = canonicalState(); boundHistory(empty);
    expect(empty.requests).toEqual([]);
  });

  it('keeps #154 unfinished command receipts and their references at the 30-to-31 boundary', () => {
    const state = canonicalState();
    const command = commandReceipt({ role: 'implementer', sessionId: 'worker' }, { verb: 'task-impl', issue: 8, pr: 17, head: candidateSha, alias: 'implementer-8', recovery: 'referenced' }, { result: 'original' }, bodyTime);
    const finished = structuredClone(command);
    finished.id = 'completed-command';
    finishCommand(finished, bodyTime, 0);
    state.requests = [command, request('referenced'), finished, ...Array.from({ length: 28 }, (_, i) => request(`r-${i}`))];
    boundHistory(state);
    expect(state.requests).toHaveLength(30);
    expect(state.requests[0]).toEqual(command);
    expect(state.requests[1].id).toBe('referenced');
    expect(state.requests.some(r => r.id === 'completed-command')).toBe(false);
    state.requests = Array.from({ length: 31 }, (_, i) => ({ ...command, id: `unfinished-${i}` }));
    expect(() => boundHistory(state)).toThrow('requests limit 30');
  });

  it('refuses all-pending overflow with an expected bounded diagnostic', () => {
    const state = canonicalState(); state.requests = Array.from({ length: 31 }, (_, i) => request(`${i}`, 'pending'));
    expect(() => boundHistory(state)).toThrow(VerbRefusal);
    expect(() => boundHistory(state)).toThrow('Metadata requests limit 30');
  });
}

function assignmentHistoryCases() {

  it('prunes inactive assignments and stale decisions while retaining pending and current decisions', () => {
    const state = canonicalState();
    state.decisionAssignments = [assignment('old'), assignment('review', true), ...Array.from({ length: 9 }, (_, i) => assignment(`inactive-${i}`))];
    state.decisions = [decision('stale', 'old'), ...Array.from({ length: 30 }, (_, i) => decision(`d-${i}`))];
    state.decisions[0].revokedAt = bodyTime; state.decisions[0].sha = previousSha;
    state.decisions[1].workCycle = 9;
    state.requests = [request('d-0', 'pending')];
    boundHistory(state);
    expect(state.decisions[0].id).toBe('d-0');
    expect(state.decisionAssignments[0].id).toBe('review');
    expect(state.decisions).toHaveLength(30);
    expect(state.decisionAssignments).toHaveLength(10);
    // Retained decisions keep both their assignment and their publication receipt.
    state.requests = [request('d-1', 'published'), ...Array.from({ length: 30 }, (_, i) => request(`unreferenced-${i}`))];
    boundHistory(state);
    expect(state.requests[0].id).toBe('d-1');
  });

  it('prunes oldest assignment, execution and requirements history but preserves current references', () => {
    const state = canonicalState();
    state.execution = execution('execution-root');
    state.assignmentHistory = Array.from({ length: 31 }, (_, i) => ({ assignment: assignment(i === 0 ? 'execution-root' : `old-${i}`),
      binding: null, progress: null, disposition: 'stopped', reason: 'Stopped', reference: taskUrl(), at: bodyTime }));
    state.executionHistory = Array.from({ length: 31 }, (_, i) => execution(i === 0 ? 'execution-root' : `old-${i}`));
    const pending = request('snapshot-reference', 'pending'); pending.operation = JSON.stringify({ requirementsHash: '1'.repeat(64) });
    state.requests.push(pending);
    state.requirementsHistory = Array.from({ length: 9 }, (_, i) => ({ requirements: { ...state.requirements, hash: i === 0 ? state.requirements.hash : `${i}`.repeat(64) }, reference: taskUrl(), at: bodyTime }));
    boundHistory(state);
    expect(state.assignmentHistory.map(h => h.assignment.id)).not.toContain('old-1');
    expect(state.executionHistory.map(e => e.assignmentId)).not.toContain('old-1');
    expect(state.requirementsHistory.map(h => h.requirements.hash)).not.toContain('2'.repeat(64));
    expect(state.assignmentHistory).toHaveLength(30); expect(state.executionHistory).toHaveLength(30); expect(state.requirementsHistory).toHaveLength(8);
  });
}

function decisionReferenceCases() {

  it('retains referenced unfinished operations and decisions on the latest head after assignment release', () => {
    const state = canonicalState();
    state.decisionAssignments = [assignment('released')];
    state.decisions = Array.from({ length: 30 }, (_, i) => ({ ...decision(`d-${i}`, 'released'), sha: previousSha }));
    state.decisions.push(decision('latest', 'released'));
    state.requests = [request('referenced'), request('discard'), ...Array.from({ length: 28 }, (_, i) => request(`r-${i}`))];
    const pending = request('pending', 'pending'); pending.operation = JSON.stringify({ decisionId: 'd-0', operationId: 'referenced', assignmentId: 'released' });
    state.requests.push(pending);
    boundHistory(state);
    expect(state.decisions.map(d => d.id)).toContain('d-0');
    expect(state.decisions.map(d => d.id)).toContain('latest');
    expect(state.decisions.map(d => d.id)).not.toContain('d-1');
    expect(state.requests.map(r => r.id)).toContain('referenced');
    expect(state.requests.map(r => r.id)).not.toContain('discard');
  });

  it('preserves an observed restored head even when the most recently recorded decision used another head', () => {
    const state = canonicalState();
    state.decisions = [...Array.from({ length: 30 }, (_, i) => ({ ...decision(`restored-${i}`, 'released'), sha: previousSha })), decision('newer', 'released')];
    boundHistory(state, undefined, new Map([[17, previousSha]]));
    expect(state.decisions).toHaveLength(30);
    expect(state.decisions.at(-1)?.id).toBe('restored-29');
  });

  it('prunes superseded decisions in active assignments unless selected for carry-over', () => {
    const state = canonicalState(); state.decisionAssignments = [assignment('review', true)];
    const old = { ...decision('old'), sha: previousSha };
    state.decisions = [old, ...Array.from({ length: 29 }, (_, i) => ({ ...decision(`stale-${i}`, 'inactive'), sha: previousSha })), decision('latest')];
    const protectedState = structuredClone(state);
    boundHistory(state);
    expect(state.decisions.map(d => d.id)).not.toContain('old');
    boundHistory(protectedState, undefined, new Map([[17, candidateSha]]), false, new Set(['old']));
    expect(protectedState.decisions.map(d => d.id)).toContain('old');
    expect(protectedState.decisions.map(d => d.id)).not.toContain('stale-0');
    expect(protectedState.decisions).toHaveLength(30);
  });

  it('keeps active assignments and retained decision references even when that refuses overflow', () => {
    const state = canonicalState();
    state.decisionAssignments = Array.from({ length: 11 }, (_, i) => assignment(`${i}`, true));
    expect(() => boundHistory(state)).toThrow('decisionAssignments limit 10');
    state.decisionAssignments = [assignment('review', true)];
    state.decisions = [decision('evidence')]; state.decisions[0].evidence = Array.from({ length: 21 }, () => taskUrl());
    expect(() => boundHistory(state)).toThrow('decisions.evidence limit 20');
    state.decisions = Array.from({ length: 31 }, (_, i) => decision(`${i}`));
    expect(() => boundHistory(state)).toThrow('decisions limit 30');
  });
}
