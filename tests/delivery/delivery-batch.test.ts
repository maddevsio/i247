import { expect, it, vi } from 'vitest';
import { deliverBatch, type BatchCandidate, type BatchForge } from '../../src/delivery/delivery-batch.js';

const members = [1, 2, 3].map(pr => ({ issue: pr + 100, pr, head: String(pr).repeat(40) }));
function fixture(failing: number[] = [], conflicting: number[] = []) {
  let base = 'b'.repeat(40);
  const checks: number[][] = [], delivered: number[] = [], rejected: number[] = [];
  const forge: BatchForge = {
    compose: rows => {
      let parent = base;
      const prefixes: BatchCandidate['members'] = [];
      for (const row of rows) {
        if (conflicting.includes(row.pr)) { forge.reject(row, 'conflict'); continue; }
        const merge = `${parent.slice(0, 36)}${row.pr.toString().padStart(4, '0')}`;
        prefixes.push({ ...row, base: parent, merge, tree: merge });
        parent = merge;
      }
      return { base, merge: parent, members: prefixes };
    },
    check: vi.fn<BatchForge['check']>(async candidate => {
      checks.push(candidate.members.map(row => row.pr));
      return candidate.members.some(row => failing.includes(row.pr)) ? { status: 'failure', step: 'unit: regression' } : { status: 'success', run: 'run-42/attempt-1' };
    }),
    deliver: vi.fn((candidate, position, run) => {
      const member = candidate.members[position];
      expect(member.base).toBe(base);
      expect(run).toBe('run-42/attempt-1');
      delivered.push(member.pr);
      base = member.merge;
    }),
    reject: vi.fn((member, reason) => {
      expect(reason).toMatch(/conflict|unit: regression/);
      rejected.push(member.pr);
    }),
  };
  return { forge, checks, delivered, rejected };
}

it('checks one composition and delivers three exact positions in queue order', async () => {
  const state = fixture();
  await deliverBatch(members, state.forge);
  expect(state.checks).toEqual([[1, 2, 3]]);
  expect(state.delivered).toEqual([1, 2, 3]);
  expect(state.rejected).toEqual([]);
  expect(vi.mocked(state.forge.deliver).mock.calls.map(call => call[1])).toEqual([0, 1, 2]);
});

it('bisects a red composition, isolates the failed step and delivers the other members', async () => {
  const state = fixture([2]);
  await deliverBatch(members, state.forge);
  expect(state.checks).toEqual([[1, 2, 3], [1, 2], [1], [2], [3]]);
  expect(state.delivered).toEqual([1, 3]);
  expect(state.rejected).toEqual([2]);
  expect(state.forge.reject).toHaveBeenCalledWith(expect.objectContaining({ pr: 2 }), 'unit: regression');
});

it('skips conflicts while retaining the order of the remaining composition', async () => {
  const state = fixture([], [2]);
  await deliverBatch(members, state.forge);
  expect(state.checks).toEqual([[1, 3]]);
  expect(state.delivered).toEqual([1, 3]);
  expect(state.rejected).toEqual([2]);
});

it('does not request CI for empty or entirely conflicting compositions', async () => {
  const state = fixture([], [1, 2, 3]);
  await deliverBatch([], state.forge);
  await deliverBatch(members, state.forge);
  expect(state.checks).toEqual([]);
  expect(state.rejected).toEqual([1, 2, 3]);
});

it('stops after an uncertain check or merge instead of bisecting an unknown outcome', async () => {
  const state = fixture();
  vi.mocked(state.forge.check).mockRejectedValueOnce(new Error('CI unavailable'));
  await expect(deliverBatch(members, state.forge)).rejects.toThrow('CI unavailable');
  expect(state.delivered).toEqual([]);
  vi.mocked(state.forge.deliver).mockImplementationOnce(() => { throw new Error('merge uncertain'); });
  await expect(deliverBatch(members, state.forge)).rejects.toThrow('merge uncertain');
  expect(state.forge.deliver).toHaveBeenCalledTimes(1);
});

it('isolates multiple failures without retrying their neighbours against an old base', async () => {
  const state = fixture([1, 3]);
  await deliverBatch(members, state.forge);
  expect(state.delivered).toEqual([2]);
  expect(state.rejected).toEqual([1, 3]);
});
