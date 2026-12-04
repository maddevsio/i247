import { expect, it } from 'vitest';
import { applyCommentRecord, commentState, parseCommentRecord, renderCommentRecord, transitionRecord } from '../../src/publication/github-comment-record.js';
import { canonicalState } from '../fixtures/github-fixture.js';

const generation = 'a'.repeat(64);

function changeFrom(before: ReturnType<typeof canonicalState>, edit: (after: typeof before) => void) {
  const after = structuredClone(before);
  edit(after);
  const record = transitionRecord(before, after, generation);
  if (record?.kind !== 'change') throw new Error('Expected record change');
  return record;
}

it('applies a removal and rejects stale concurrent writes to the same fields', () => {
  const before = canonicalState();
  before.executionHistory = [];
  before.requests.push({ id: 'retired', digest: generation, publication: null });
  const removed = changeFrom(before, after => { delete after.executionHistory; after.requests.pop(); });
  const live = applyCommentRecord(commentState(before), removed)!;
  expect(live).not.toHaveProperty('executionHistory');
  expect(live.requests).toEqual([]);
  expect(applyCommentRecord(live, removed)).toBeNull();
  const replacement = changeFrom(before, after => { after.requests[0].digest = 'b'.repeat(64); });
  expect(applyCommentRecord(live, replacement)).toBeNull();
});

it('rejects a second competing owner and a write bound to a reconciled requirements digest', () => {
  const occupied = commentState(canonicalState());
  const before = { ...occupied, assignment: null };
  const assign = (id: string) => changeFrom(before, after => { after.assignment = { ...occupied.assignment!, id }; });
  const first = applyCommentRecord(before, assign('first'))!;
  expect(applyCommentRecord(first, assign('second'))).toBeNull();
  const mismatched = { ...before, requirements: { ...before.requirements, hash: 'b'.repeat(64) } };
  expect(applyCommentRecord(mismatched, assign('first'))).toBeNull();
});

it('replays independent reviewer scopes and rejects two active assignments for the same role and scope', () => {
  const before = commentState(canonicalState());
  const assign = (id: string, role: string, scope: string[]) => changeFrom(before, after => {
    after.decisionAssignments.push({ ...before.assignment!, id, role, scope });
  });
  const first = applyCommentRecord(before, assign('first', 'reviewer', ['SCOPE']))!;
  expect(applyCommentRecord(first, assign('competing', 'reviewer', ['SCOPE', 'OTHER']))).toBeNull();
  expect(applyCommentRecord(first, assign('independent', 'reviewer', ['OTHER']))?.decisionAssignments).toHaveLength(2);
  expect(applyCommentRecord(first, assign('other-role', 'acceptor', ['SCOPE']))?.decisionAssignments).toHaveLength(2);
});

it('decodes only complete record markers and rejects invalid field operations', () => {
  const before = commentState(canonicalState());
  const change = changeFrom(before, after => { after.binding = null; });
  expect(parseCommentRecord('An unrelated discussion.')).toBeNull();
  expect(() => parseCommentRecord('<!-- project-24-7:issue-record:v1 ¬ -->')).toThrow('Malformed canonical issue record');
  expect(parseCommentRecord(renderCommentRecord(change, 'Recorded fact'))).toEqual(JSON.parse(JSON.stringify(change)));
  for (const invalid of [
    { field: 'binding', key: 'unsupported', previous: null, value: null },
    { field: '__proto__', previous: null, value: {} },
    { field: 'schemaVersion', previous: changeFrom(before, next => { next.schemaVersion++; }).changes[0].previous, value: 'unrecognized' },
  ]) {
    expect(applyCommentRecord(before, { ...change, changes: [invalid] })).toBeNull();
  }
});
