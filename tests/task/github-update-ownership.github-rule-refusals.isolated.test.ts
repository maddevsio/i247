import { actors, base, bodyTime, candidateSha, canonicalState, decision, previousSha, result, settings, updateState } from '../fixtures/github-update-fixture.js';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as ownership from '../../src/task/github-update-ownership.js';
import * as worker from '../../src/task/github-update-progress.js';
import { decisionOperation } from '../../src/task/github-update-decision.js';
import type { Decision, Update } from '../../src/task/github-update-input.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { requireDecisionAssignment } from '../../src/task/github-decision-assignment.js';

function refusal(run: () => unknown, message: string) {
  expect(run).toThrow(VerbRefusal);
  expect(run).toThrow(message);
  expect(run).toThrow(/; next: /);
}

it('keeps publication domain rules on the refusal path', () => {
  const files = ['ownership', 'progress', 'decision'].map(name => readFileSync(new URL(`../../src/task/github-update-${name}.ts`, import.meta.url), 'utf8'));
  expect(files.join('\n')).not.toMatch(/throw new Error/);
  for (const file of files) expect(file).toContain('throw new VerbRefusal');
});

it('refuses each ownership rule with recovery guidance', () => {
  const state = canonicalState();
  const config = updateState.f.config;
  const target = { targetId: 'new', targetOwner: 'new', targetRole: 'implementer', targetSession: 'new', targetReference: 't3-thread://thread/new', scope: ['SCOPE'] };
  const release = { ...base('release', 'release'), assignmentId: state.assignment!.id, workCycle: 1, disposition: 'stopped', reason: 'Stop', reference: state.issue } as Extract<Update, { action: 'release' }>;
  const assign = { ...base('assign', 'assign'), ...target } as Extract<Update, { action: 'assign' }>;
  const rework = { ...base('rework', 'rework'), pr: 17, workCycle: 2 } as Update;
  const independent = { ...base('independent', 'assign-decision'), ...target, purpose: 'review', targetRole: 'reviewer' } as Extract<Update, { action: 'assign-decision' }>;
  const apply = (input: Update, snapshot = structuredClone(state), actor = actors.coordinator) =>
    () => ownership.applyOwnership(config, actor, input, snapshot, settings(), bodyTime);
  expect(apply(release, undefined, actors.implementer)).toThrow(VerbRefusal);
  expect(apply(release, undefined, actors.implementer)).toThrow('Forbidden: task.release');
  refusal(apply({ ...release, assignmentId: 'foreign' }), 'Current primary assignment');
  const assigned = { ...state.assignment!, id: 'decision', role: 'reviewer', active: false };
  refusal(apply({ ...release, assignmentId: 'decision' }, { ...state, decisionAssignments: [assigned] }), 'Current decision assignment');
  refusal(apply(assign), 'no duplicate ownership');
  const inactive = { ...state, assignment: { ...state.assignment!, active: false } };
  refusal(apply({ ...assign, scope: ['FOREIGN'] }, structuredClone(inactive)), 'outside configured');
  refusal(apply({ ...assign, targetId: state.assignment!.id }, structuredClone(inactive)), 'ID already used');
  expect(apply(rework, undefined, actors.implementer)).toThrow(VerbRefusal);
  expect(apply(rework, undefined, actors.implementer)).toThrow('Forbidden: task.assign');
  refusal(apply(rework, structuredClone(inactive)), 'Active primary');
  refusal(apply(rework), 'Stale work cycle');
  refusal(apply({ ...independent, targetSession: state.assignment!.sessionId }), 'non-independent');
  refusal(apply(independent, { ...state, decisionAssignments: [{ ...assigned, active: true }] }), 'Decision scope already assigned');
});

it('refuses each worker rule with recovery guidance', () => {
  const state = canonicalState();
  const input = result() as Extract<Update, { action: 'progress' }>;
  const start = { ...base('start', 'start'), assignmentId: state.assignment!.id, workCycle: 1, facts: {} } as Extract<Update, { action: 'start' }>;
  const apply = (operation: Update, snapshot = structuredClone(state), actor = actors.implementer) =>
    () => worker.applyWorkerUpdate(updateState.f.config, actor, operation, snapshot, settings(), bodyTime);
  expect(apply(input, undefined, actors.coordinator)).toThrow('Forbidden: work.submit');
  refusal(apply(input, undefined, { ...actors.implementer, sessionId: 'foreign' }), 'ownership required');
  refusal(apply({ ...start, assignmentId: 'foreign' }), 'Current primary assignment');
  const execution = { assignmentId: state.assignment!.id, workCycle: 1, input: null, output: null, resources: null, checkpointDue: null, wait: null, next: null, startedAt: bodyTime, progressedAt: null, progress: null };
  refusal(apply(start, { ...state, execution }), 'cannot backdate start');
  refusal(apply({ ...input, workCycle: 2 }), 'Stale work cycle');
  refusal(apply({ ...result(), progress: { ...result().progress, sha: previousSha } } as Update), 'actual PR head');
  refusal(apply({ ...result(), progress: { ...result().progress, outcomes: [{ id: 'FOREIGN', verdict: 'passed', summary: 'Foreign', evidence: [state.issue] }] } } as Update), 'outside owned');
});

it('preserves an unexpected PR transport fault as an ordinary error', () => {
  const fault = new Error('PR transport failed');
  updateState.f.hook(endpoint => { if (endpoint.includes('/pulls/')) throw fault; });
  const run = () => worker.applyWorkerUpdate(updateState.f.config, actors.implementer, result() as Update, canonicalState(), settings(), bodyTime);
  expect(run).toThrow(fault);
  expect(run).not.toThrow(VerbRefusal);
});

it('is unable to reconcile an Issue whose newly observed description is missing', () => {
  const { f } = updateState;
  const state = canonicalState();
  const original = structuredClone(state.requirements);
  const input = { ...base('empty-description', 'reconcile'), action: 'reconcile' } as const;
  Object.assign(f.issues.get(8)!, { body: null });
  expect(() => worker.applyWorkerUpdate(f.config, actors.implementer, input, state, settings(), bodyTime)).toThrow('Issue lacks canonical requirements');
  expect(state.requirements).toEqual(original);
  expect(f.calls.some(call => call.patch)).toBe(false);
});

it('refuses each decision rule with recovery guidance', () => {
  const state = canonicalState();
  state.decisionAssignments = [{ ...state.assignment!, id: 'accept-assignment', role: 'acceptor', sessionId: actors.acceptor.sessionId }];
  const config = updateState.f.config;
  const policy = settings();
  const input = decision() as Extract<Decision, { action: 'record' }>;
  const apply = (operation: Decision, snapshot = structuredClone(state)) =>
    () => decisionOperation(config, actors.acceptor)(operation, snapshot, policy, bodyTime);
  refusal(apply({ ...base('revoke', 'revoke'), decisionId: 'missing' } as Decision), 'Own decision');
  refusal(apply({ ...input, assignmentId: 'foreign' }), 'Current independent');
  refusal(apply({ ...input, sha: previousSha }), 'actual PR head');
  const record = { id: 'old', assignmentId: 'accept-assignment', purpose: 'acceptance', role: 'acceptor', sessionId: actors.acceptor.sessionId, pr: 17, sha: candidateSha, requirementsHash: state.requirements.hash, workCycle: 1, scope: ['SCOPE'], verdict: 'passed' as const, evidence: [state.issue], reason: 'Old', at: bodyTime, revokedAt: bodyTime };
  refusal(apply({ ...base('link', 'link-comment'), decisionId: 'old', reference: state.issue } as Decision, { ...state, decisions: [record] }), 'Current owned decision');
  policy.decisions = { acceptance: { roles: ['acceptor'], criterion: 'SCOPE', marker: 'Accept', verdicts: { positive: 'accept', negative: 'reject' }, required: 'all', kind: 'human', guidance: 'product', humanHandoff: false } };
  refusal(apply(input), 'Human decisions are reserved');
});


it('requires an exact published candidate for Orca decisions even without workflow prerequisites', () => {
  const config = { ...settings(), workflow: undefined };
  const state = canonicalState();
  expect(requireDecisionAssignment(config, state, 'review')).toBeUndefined();
  expect(() => requireDecisionAssignment(config, state, 'review', true)).toThrow('Current task-impl');
  const published = canonicalState();
  published.progress = { ...result().progress, outcomes: undefined, at: bodyTime, operationId: 'result' };
  published.requests = [{
    id: 'result', digest: 'a'.repeat(64),
    publication: { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null },
  }];
  expect(requireDecisionAssignment(config, published, 'review', true)).toBe(candidateSha);
});
