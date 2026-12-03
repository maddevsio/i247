import * as fixture from '../fixtures/pr-status-fixture.js';
import { canonicalState } from '../fixtures/github-fixture.js';
import { expect, it } from 'vitest';
import { bodyProse, bodyFacts } from '../../src/pr/pr-body-facts.js';
import { observePr } from '../../src/pr/pr-observation.js';

it('preserves bounded prose across legacy migration and repeated publication', () => {
  expect(bodyProse('Legacy\n<!-- managed -->')).toEqual({ summary: 'Legacy', notes: '' });
  expect(bodyProse('## Summary\n\nFixed.\n\nCloses #8\n\n## Readiness\nIgnored\n\n## Notes\n\nLimit.\n\n## Final acceptance\n- [ ] Pending')).toEqual({ summary: 'Fixed.', notes: 'Limit.' });
  expect(bodyProse('## Summary\nDone')).toEqual({ summary: 'Done', notes: '' });
  expect(bodyProse('x'.repeat(1000)).summary).toHaveLength(1000);
  const facts = observePr(fixture.example(), 16);
  facts.pull.body = null;
  expect(bodyFacts(fixture.example(), facts)).toMatchObject({ summary: '', acRows: [] });
});

it('uses only the current owner, assignment, cycle and requirements for AC evidence', () => {
  const facts = observePr(fixture.example(), 16);
  const state = canonicalState();
  state.requirements.snapshot = '## Acceptance criteria\n- [ ] **AC-01** — One\n';
  state.progress = { sha: fixture.candidateSha, reason: 'Fixed.', next: 'Review', trigger: 'Candidate', evidence: [], slices: [], at: state.updatedAt,
    assignmentId: state.assignment!.id, role: state.assignment!.role, sessionId: state.assignment!.sessionId,
    requirementsHash: state.requirements.hash, workCycle: 1,
    acEvidence: [{ id: 'AC-01', status: 'verified', evidence: ['https://github.com/org/repo/actions/runs/1'], remaining: '' }] };
  facts.metadata = state;
  expect(bodyFacts(fixture.example(), facts)).toMatchObject({ summary: 'Fixed.', notes: '', acRows: [{ status: 'verified' }] });
  for (const progress of [
    { ...state.progress, assignmentId: 'foreign' }, { ...state.progress, role: 'reviewer' },
    { ...state.progress, sessionId: 'foreign' }, { ...state.progress, requirementsHash: 'changed' },
    { ...state.progress, workCycle: 2 }, { ...state.progress, sha: fixture.previousSha },
  ]) {
    facts.metadata = { ...state, progress };
    expect(bodyFacts(fixture.example(), facts).acRows[0].status).toBe('in-progress');
  }
  facts.metadata = state;
  state.progress.acEvidence![0].status = 'in-progress';
  state.progress.acEvidence![0].remaining = '[gates] Current result, CI, review and acceptance';
  const passed = { requiredForDelivery: true, verdict: 'passed', refs: ['https://github.com/org/repo/pull/1#issuecomment-2'] };
  expect(bodyFacts(fixture.example(), facts, [passed]).acRows[0]).toMatchObject({ status: 'verified', remaining: '', evidence: [...state.progress.acEvidence![0].evidence, ...passed.refs] });
  expect(bodyFacts(fixture.example(), facts, [{ ...passed, verdict: 'unknown' }]).acRows[0].status).toBe('in-progress');
  expect(bodyFacts(fixture.example(), facts, [{ ...passed, requiredForDelivery: false }]).acRows[0].status).toBe('in-progress');
  for (const remaining of ['', 'Implementer: finish migration', 'Live measurements', 'Measurements after landing']) {
    state.progress.acEvidence![0].remaining = remaining;
    expect(bodyFacts(fixture.example(), facts, [passed]).acRows[0]).toMatchObject({ status: 'in-progress', remaining });
  }
  state.progress.acEvidence![0].status = 'failed';
  expect(bodyFacts(fixture.example(), facts, [passed]).acRows[0].status).toBe('failed');
  facts.metadata = { ...state, assignment: null };
  expect(bodyFacts(fixture.example(), facts).acRows[0].status).toBe('in-progress');
  facts.metadata = { ...state, assignment: { ...state.assignment!, active: false } };
  expect(bodyFacts(fixture.example(), facts).acRows[0].status).toBe('in-progress');
  facts.metadata = { ...state, progress: { ...state.progress, acEvidence: undefined, notes: 'Limit.' } };
  expect(bodyFacts(fixture.example(), facts)).toMatchObject({ notes: 'Limit.', acRows: [{ status: 'in-progress' }] });
});
