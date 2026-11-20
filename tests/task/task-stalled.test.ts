import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { expect, it } from 'vitest';
import { canonicalState, bodyTime } from '../fixtures/github-fixture.js';
import { stalledSignal, stalledReactionLine, recordTriage, triageNotification } from '../../src/task/task-stalled.js';
import { configuration, actors } from '../fixtures/fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { stalledThresholds } from '../../src/config/config.js';
import type { BodyState } from '../../src/publication/github-body.js';

const later = '2026-11-10T21:00:00.000Z';
const after = '2026-11-10T22:00:00.000Z';
const limits = { ownReturns: 2, externalReturns: 2, afterHours: 6 };
function decision(state: BodyState, id: string, verdict: 'passed' | 'failed' | 'blocked', at = later, sha = 'a'.repeat(40)) {
state.decisions.push({ id, pr: 17, assignmentId: 'reviewer', purpose: 'review', role: 'reviewer', sessionId: 'reviewer', sha,
  requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict, evidence: [state.issue], reason: 'Review', at, revokedAt: null });
state.requests.push({ id, digest: 'b'.repeat(64), publication: { pr: 17, sha, workCycle: 1, status: 'published', error: null },
  command: { verb: 'review', issue: 8, alias: 'reviewer-8', role: 'reviewer', startedAt: at, finishedAt: at, exit: 0 } });
}

it('keeps unknown or inactive ownership quiet and validates thresholds', () => {
  expect(stalledSignal(null)).toBeNull();
  const state = canonicalState(); state.assignment!.active = false;
  expect(stalledSignal(state)).toBeNull();
  expect(stalledThresholds.parse({})).toEqual({ ownReturns: 3, externalReturns: 3, afterHours: 6 });
  for (const value of [0, -1, Infinity]) expect(() => stalledThresholds.parse({ afterHours: value })).toThrow();
});
it('counts published own returns separately and ignores pending/failed publications and old assignments', () => {
  const state = canonicalState();
  decision(state, 'one', 'failed'); decision(state, 'two', 'failed'); decision(state, 'blocked', 'blocked');
  decision(state, 'missing-publication', 'failed'); state.requests.at(-1)!.publication = null;
  decision(state, 'unpublished', 'failed'); state.requests.at(-1)!.publication!.status = 'pending';
  decision(state, 'error', 'failed'); state.requests.at(-1)!.publication!.error = 'uncertain';
  decision(state, 'old', 'failed', '2026-11-09T20:00:00Z');
  expect(stalledSignal(state, limits, Date.parse(after))).toMatchObject({ ownReturns: 2, externalReturns: 0, ageHours: 2, line: asymmetric.stringContaining('2 returns') });
  expect(stalledSignal(state, undefined, Date.parse(after))!.line).toBeNull();
});
it('counts passed decisions requiring re-check on another head, excluding answers to own returns', () => {
  const state = canonicalState();
  decision(state, 'passed', 'passed');
  expect(stalledSignal(state, limits, Date.parse(after))!.externalReturns).toBe(0);
  decision(state, 'rechecked', 'passed', after, 'c'.repeat(40));
  expect(stalledSignal(state, limits, Date.parse(after))!.externalReturns).toBe(1);
  state.decisions[0].revokedAt = after;
  expect(stalledSignal(state, limits, Date.parse(after))!.externalReturns).toBe(1);
  decision(state, 'own', 'failed');
  expect(stalledSignal(state, limits, Date.parse(after))!.externalReturns).toBe(0);
});
it('counts a revoked approval only with published different-head evidence at revocation', () => {
  const state = canonicalState();
  decision(state, 'approved', 'passed');
  state.decisions[0].revokedAt = after;
  const receipt = { id: 'revoke', digest: 'b'.repeat(64), publication: { pr: 17, sha: 'c'.repeat(40), workCycle: 1, status: 'published' as const, error: null },
    command: { verb: 'task-update', issue: 8, alias: 'reviewer-8', role: 'reviewer', startedAt: after, finishedAt: after, exit: 0 } };
  state.requests.push({ id: 'no-publication', digest: 'b'.repeat(64), publication: null }, { ...receipt, id: 'unknown-clock', command: undefined }, receipt);
  expect(stalledSignal(state, { ...limits, externalReturns: 1 }, Date.parse(after))!.line).toContain('1 external');
  state.triage = { requestId: 'triaged', assignmentId: state.assignment!.id, at: after, action: 'keep', reason: 'Continue', role: 'coordinator', sessionId: 'director', counts: { ownReturns: 0, externalReturns: 1, ageHours: 2 } };
  decision(state, 'after-triage-recheck', 'passed', '2026-11-10T23:00:00Z', 'c'.repeat(40));
  expect(stalledSignal(state, limits, Date.parse(after))!.externalReturns).toBe(0);
  state.decisions.pop();
  receipt.publication.sha = 'a'.repeat(40);
  expect(stalledSignal(state, limits, Date.parse(after))!.externalReturns).toBe(0);
  state.assignment = null;
  expect(stalledSignal(state)).toBeNull();
});
it('signals at the age threshold and clamps future timestamps', () => {
  const state = canonicalState();
  expect(stalledSignal(state, limits, Date.parse(bodyTime) - 1000)!.ageHours).toBe(0);
  expect(stalledSignal(state, limits, Date.parse(bodyTime) + 6 * 3600000)!.line).toContain('6.0h');
});
it('adds advice to the same detector facts while retaining total age after triage', () => {
  const config = configuration(); const state = canonicalState();
  const settings = readinessForIssue(config.githubReadiness!, 8);
  recordTriage(config, actors.coordinator, { requestId: 'triaged', decision: 'keep', reason: 'Finish the remaining outcome' }, state, settings, after);
  const policy = { ...limits, advice: { rules: [{ level: 1, metric: 'ageHours' as const, at: 6, action: 'Identify the remaining outcome.' }] } };
  const snapshot = structuredClone(state);
  const now = Date.parse(after) + 6 * 3600000;
  expect(stalledSignal(state, policy, now)).toMatchObject({ ageHours: 6, totalAgeHours: 8, since: after, ageBaseline: 'triage', advice: { level: 1 } });
  expect(stalledSignal(state, { ...policy, advice: { enabled: false } }, now)).toMatchObject({ ageHours: 6, totalAgeHours: 8, advice: null, line: asymmetric.stringContaining('stalled') });
  expect(stalledSignal(state, policy, Date.parse(after))!.advice).toBeNull();
  expect(state).toEqual(snapshot);
  state.triage!.assignmentId = 'previous-assignment';
  expect(stalledSignal(state, policy, now)).toMatchObject({ ageHours: 8, totalAgeHours: 8, ageBaseline: 'assignment' });
});
it('records each triage action, resets every counter and allows the next crossing', () => {
  const config = configuration(); const settings = readinessForIssue(config.githubReadiness!, 8);
  for (const action of ['keep', 'split', 'restart', 'reprioritize'] as const) {
    const state = canonicalState(); decision(state, 'passed', 'passed'); decision(state, 'new-head', 'passed', after, 'c'.repeat(40));
    decision(state, 'own', 'failed', after, 'd'.repeat(40));
    recordTriage(config, actors.coordinator, { requestId: action, decision: action, reason: 'Scope too wide' }, state, settings, after);
    expect(state.triage).toMatchObject({ action, reason: 'Scope too wide', counts: { ownReturns: 1, externalReturns: 1, ageHours: 2 } });
    expect(stalledSignal(state, limits, Date.parse(after))).toMatchObject({ ownReturns: 0, externalReturns: 0, ageHours: 0, line: null });
    expect(stalledSignal(state, limits, Date.parse(after) + 6 * 3600000)!.line).not.toBeNull();
    state.assignment!.id = 'replacement';
    expect(stalledSignal(state, limits, Date.parse(after))!.ageHours).toBe(2);
  }
});
it('keeps reaction unknown until a subsequent current published passed result proves reported progress', () => {
  const config = configuration(); const state = canonicalState();
  recordTriage(config, actors.coordinator, { requestId: 'triage', decision: 'keep', reason: 'Finish\nthe outcome' }, state, readinessForIssue(config.githubReadiness!, 8), later);
  const reaction = () => stalledSignal(state, limits, Date.parse(after))!.reaction;
  expect(stalledReactionLine(null)).toBe('');
  expect(reaction()).toMatchObject({ outcome: 'unknown', proof: null, nextExpectedProof: null });
  expect(stalledReactionLine(reaction())).toContain('Finish the outcome; next proof: unknown; outcome: unknown');
  state.execution = { assignmentId: state.assignment!.id, workCycle: 1, input: null, output: null, resources: null, checkpointDue: null, wait: null, next: 'Published candidate proof', startedAt: bodyTime, progressedAt: after, progress: 'Acknowledged' };
  expect(reaction()).toMatchObject({ outcome: 'unknown', nextExpectedProof: 'Published candidate proof' });
  state.progress = { sha: 'a'.repeat(40), at: after, reason: 'Candidate ready', next: 'Review', trigger: 'Reply', evidence: [state.issue], slices: [],
    requirementsHash: state.requirements.hash, role: state.assignment!.role, sessionId: state.assignment!.sessionId, assignmentId: state.assignment!.id, operationId: 'result', workCycle: 1,
    outcomes: [{ id: 'SCOPE', verdict: 'passed', summary: 'Scoped result', evidence: [state.issue] }] };
  expect(reaction()!.outcome).toBe('unknown');
  state.requests.push({ id: 'result', digest: 'b'.repeat(64), publication: { pr: 17, sha: state.progress.sha, workCycle: 1, status: 'published', error: null } });
  expect(reaction()).toMatchObject({ outcome: 'progress-observed', proof: { at: after, outcome: 'SCOPE', evidence: [state.issue] } });
  state.progress.at = later;
  expect(reaction()!.outcome).toBe('unknown');
  state.progress.at = after; state.progress.outcomes![0].verdict = 'unknown';
  expect(reaction()!.outcome).toBe('unknown');
  state.progress.outcomes![0].verdict = 'passed'; state.progress.requirementsHash = '0'.repeat(64);
  expect(reaction()!.outcome).toBe('unknown');
  state.execution.assignmentId = 'old';
  expect(reaction()!.nextExpectedProof).toBeNull();
  state.execution.assignmentId = state.assignment!.id; state.execution.workCycle = 2;
  expect(reaction()!.nextExpectedProof).toBeNull();
});
it('enforces triage role and active assignment and prints the supervisor line', () => {
  const config = configuration(); const state = canonicalState(); const settings = readinessForIssue(config.githubReadiness!, 8);
  expect(() => recordTriage(config, actors.implementer, { requestId: 'x', decision: 'keep', reason: 'x' }, state, settings, after)).toThrow('Forbidden: task.triage');
  recordTriage(config, { role: 'supervisor', sessionId: 'supervisor' }, { requestId: 's', decision: 'keep', reason: 'x' }, state, settings, after);
  expect(triageNotification(8, { ...state.triage!, action: 'split', reason: 'one\ntwo' })).toMatch(/Notify supervisor: #8: 0 own, 0 external, .*h; split: one two/);
  state.assignment!.active = false;
  expect(() => recordTriage(config, actors.coordinator, { requestId: 'stopped', decision: 'keep', reason: 'x' }, state, settings, after)).toThrow('Active implementer');
  state.assignment = null;
  expect(() => recordTriage(config, actors.coordinator, { requestId: 'x', decision: 'keep', reason: 'x' }, state, settings, after)).toThrow('Active implementer');
});

// #563: review and acceptance on 1b114598 were renewed after the 6ad46029 main merge.
it('counts the published review and acceptance rechecks in the #563 history once per passed decision', () => {
  const state = canonicalState();
  const previous = '1b114598b7147406750d8eb1b5313ecd16e7928b';
  const merged = '6ad460295df57d1d35c836560b43a23be325c9d3';
  decision(state, 'review-before-merge', 'passed', later, previous);
  decision(state, 'acceptance-before-merge', 'passed', later, previous);
  state.decisions.at(-1)!.purpose = 'acceptance';
  state.decisions.at(-1)!.role = 'acceptor';
  decision(state, 'review-recheck', 'passed', after, merged);
  decision(state, 'acceptance-recheck', 'passed', after, merged);
  state.decisions.at(-1)!.purpose = 'acceptance';
  state.decisions.at(-1)!.role = 'acceptor';
  expect(stalledSignal(state, limits, Date.parse(after))).toMatchObject({ externalReturns: 2, line: asymmetric.stringContaining('2 external') });
});
