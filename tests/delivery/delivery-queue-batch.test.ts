import { localDeliveries } from '../../src/delivery/delivery-marker.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { add, edit, queueState } from '../fixtures/delivery-queue-fixture.js';
import { readBodyState } from '../../src/github/github-body.js';
import { batchQueueFixture } from '../fixtures/batch-queue-fixture.js';
import { VerbRefusal } from '../../src/cli/verb-refusal.js';
import * as githubProcess from '../../src/github/github-process.js';
let f: ReturnType<typeof batchQueueFixture>;
const run = (max?: number) => f.run(max);
beforeEach(() => { f = batchQueueFixture(); });
afterEach(() => { vi.restoreAllMocks(); f.temp.remove(); });

it('runs candidate CI once and publishes three guarded deliveries in queue order', async () => {
  const result = await run();
  expect(f.deliver.mock.results.find(value => value.type === 'throw')?.value).toBeUndefined();
  expect(result).toMatchObject({ delivered: 3, skipped: 0 });
  expect(queueState.dispatches).toHaveLength(1);
  expect(f.checks).toEqual([[1, 2, 3]]); expect(queueState.merged).toEqual([1, 2, 3]);
  const observations = f.deliver.mock.calls.map(call => call[4]!);
  for (const [index, member] of f.check.mock.calls[0][2].members.entries()) {
    const state = readBodyState(queueState.issues.get(member.issue)!.body, queueState.issues.get(member.issue)!.html_url)!;
    expect(queueState.issues.get(member.issue)!.state).toBe('closed');
    expect(state.delivery).toMatchObject({ pr: member.pr, sha: member.head });
    expect(state.deliveryVerification).toMatchObject({ head: member.head, testedMerge: member.merge, status: 'matched',
      testedTree: member.tree, actualTree: member.tree, batch: { candidate: f.check.mock.calls[0][2].merge, run: 'https://github.com/run/42', attempt: 1, position: index + 1 } });
  }
  expect(observations.map(value => value.batch!.position)).toEqual([0, 1, 2]);
  expect(new Set(observations.map(value => value.batch!.candidate.merge)).size).toBe(1);
  for (const value of observations) {
    const member = value.batch!.candidate.members[value.batch!.position];
    expect(value.ci.get(member.head)!.batch).toMatchObject({ head: member.head, pr: member.pr, position: value.batch!.position + 1 });
  }
});

it('bisects red CI against each current base, returns the failing step, and delivers the rest', async () => {
  f.failures.add(2);
  edit(2, state => { state.assignment!.owner = 'worker-two'; });
  const result = await run();
  expect(result).toMatchObject({ delivered: 2, skipped: 1 });
  expect(f.checks).toEqual([[1, 2, 3], [1, 2], [1], [2], [3]]);
  expect(queueState.merged).toEqual([1, 3]);
  expect(result.entries.find(entry => entry.pr === 2)!.next).toContain('worker-two: unit regression; https://github.com/run/45');
});

it('skips a conflicting PR and tests the remaining composition once', async () => {
  f.conflicts.add(2);
  expect(await run()).toMatchObject({ delivered: 2, skipped: 1 });
  expect(f.checks).toEqual([[1, 3]]); expect(queueState.merged).toEqual([1, 3]);
});

it('honours queue bounds and configured batch size', async () => {
  queueState.config.projects.example.delivery!.batch!.max = 2;
  expect(await run(3)).toMatchObject({ delivered: 3 });
  expect(f.checks).toEqual([[1, 2], [3]]);
  add(4);
  expect(await run(1)).toMatchObject({ delivered: 1 });
});

it('rejects admission failures before any batch CI', async () => {
  queueState.pulls.get(2)!.draft = true;
  expect(await run()).toMatchObject({ delivered: 2, skipped: 1 });
  expect(f.checks).toEqual([[1, 3]]);
});

it('stops at uncertain CI and reports every unattempted member across later batches', async () => {
  add(4);
  f.check.mockRejectedValue(new Error('unknown transport outcome'));
  expect(await run()).toMatchObject({ delivered: 0, skipped: 4 });
  expect(f.deliver).not.toHaveBeenCalled();
  expect(localDeliveries(queueState.config.projects.example)).toEqual([]);
});

it('keeps rate limits visible at admission and batch CI boundaries', async () => {
  f.check.mockRejectedValue(new githubProcess.GithubRateLimit('quota'));
  await expect(run()).rejects.toThrow('quota');
});

it.each(['tree', 'parent', 'unavailable'] as const)('stops after real post-merge %s verification failure', async field => {
  f.controls.commitFault = field;
  const result = await run();
  expect(result).toMatchObject({ delivered: 1, skipped: 2 });
  expect(result.entries[0].next).toContain('Unverified batch');
  expect(queueState.merged).toEqual([1]);
});

it('reports exact refusal guidance and generic uncertain outcomes separately', async () => {
  f.check.mockRejectedValue(new VerbRefusal('base moved'));
  expect((await run()).entries.every(entry => entry.next.includes('base moved'))).toBe(true);
});

it.each(['retained', 'collision', 'uncertain'] as const)('verifies %s candidate ref observations', async mode => {
  const process = f.transport.getMockImplementation()!;
  f.transport.mockImplementation((command, args, options) => {
    const endpoint = String(args?.[1]);
    if (endpoint.includes('/git/matching-refs/heads/')) {
      if (mode === 'uncertain') return '[]';
      const ref = 'refs/heads/' + endpoint.split('/git/matching-refs/heads/')[1];
      const sha = mode === 'collision' ? 'f'.repeat(40) : [...queueState.parents.keys()].at(-1);
      return JSON.stringify([{ ref, object: { sha } }]);
    }
    return process(command, args, options);
  });
  expect(await run()).toMatchObject({ delivered: mode === 'retained' ? 3 : 0 });
  if (mode !== 'retained') expect(f.check).not.toHaveBeenCalled();
});

it('preserves unknown admission outcomes and continues with other admitted candidates', async () => {
  queueState.failure = 'repos/maddevsio/i247/pulls/2';
  const result = await run();
  expect(result).toMatchObject({ delivered: 2, skipped: 1 });
  expect(result.entries.find(entry => entry.pr === 2)!.next).toContain('uncertain');
});

it('retains a failed run without native failed-step data for implementer diagnosis', async () => {
  f.failures.add(1).add(2).add(3);
  const check = f.check.getMockImplementation()!;
  f.check.mockImplementation(async (...args) => {
    const ci = await check(...args);
    return { ...ci, jobs: ci.jobs.map(job => ({ ...job, steps: undefined })), reason: 'required_jobs_failed' };
  });
  const result = await run();
  expect(result).toMatchObject({ delivered: 0, skipped: 3 });
  expect(result.entries.every(entry => entry.next.includes('required_jobs_failed'))).toBe(true);
});

it('defaults to three members when project batch settings are omitted', async () => {
  delete queueState.config.projects.example.delivery;
  expect(await run()).toMatchObject({ delivered: 3 });
  expect(f.checks).toEqual([[1, 2, 3]]);
});

it('keeps exact member markers throughout candidate CI and clears them after delivery', async () => {
  const check = f.check.getMockImplementation()!;
  f.check.mockImplementation((...args) => {
    const active = localDeliveries(queueState.config.projects.example);
    expect(active.map(member => member.pr).sort()).toEqual([1, 2, 3]);
    for (const member of active) expect(member.head).toBe(queueState.pulls.get(member.pr)!.head.sha);
    return check(...args);
  });
  expect(await run()).toMatchObject({ delivered: 3 });
  expect(localDeliveries(queueState.config.projects.example)).toEqual([]);
});

it.each(['head', 'decision', 'closed', 'draft', 'inactive', 'retarget', 'merged', 'metadata'] as const)('recomposes before the first merge after a later member changes %s during CI', async field => {
  const check = f.check.getMockImplementation()!;
  let original = '';
  f.check.mockImplementation(async (...args) => {
    const ci = await check(...args);
    if (!original) {
      original = args[2].merge;
      if (field === 'head') queueState.pulls.get(2)!.head.sha = 'f'.repeat(40);
      if (field === 'decision') edit(2, state => { state.decisions[0].revokedAt = '2026-11-11T00:00:00Z'; });
      if (field === 'closed') queueState.pulls.get(2)!.state = 'closed';
      if (field === 'draft') queueState.pulls.get(2)!.draft = true;
      if (field === 'inactive') edit(2, state => { state.assignment!.active = false; });
      if (field === 'retarget') queueState.pulls.get(2)!.base.ref = 'other';
      if (field === 'merged') queueState.pulls.get(2)!.merged = true;
      if (field === 'metadata') queueState.issues.get(2)!.body = 'Unmanaged issue';
    } else expect(queueState.merged).toEqual([]);
    return ci;
  });
  expect(await run()).toMatchObject({ delivered: 2, skipped: 1 });
  expect(f.checks).toEqual([[1, 2, 3], [1, 3]]);
  expect(queueState.merged).toEqual([1, 3]);
  for (const number of [1, 3]) expect(batchState(number).batch).not.toMatchObject({ candidate: original });
});

it('rechecks the remaining cohort after each completed merge', async () => {
  f.controls.afterMerge = number => { if (number === 1) queueState.pulls.get(3)!.head.sha = 'f'.repeat(40); };
  expect(await run()).toMatchObject({ delivered: 2, skipped: 1 });
  expect(f.checks).toEqual([[1, 2, 3], [2]]);
  expect(queueState.merged).toEqual([1, 2]);
  expect(batchState(1).batch).toMatchObject({ candidate: f.check.mock.calls[0][2].merge, position: 1 });
  expect(batchState(2).batch).toMatchObject({ candidate: f.check.mock.calls[1][2].merge, position: 1 });
});

it('recovers a partially completed batch through real persistence without remerging its members', async () => {
  f.controls.closeFailure = 2;
  expect(await run()).toMatchObject({ delivered: 1, skipped: 2 });
  expect(queueState.merged).toEqual([1, 2]);
  const retained = batchState(2);
  expect(retained).toMatchObject({ status: 'matched', head: '2'.repeat(40), batch: { candidate: f.check.mock.calls[0][2].merge, run: 'https://github.com/run/42', attempt: 1, position: 2 } });
  expect(queueState.issues.get(2)!.state).toBe('open');
  expect(await run()).toMatchObject({ delivered: 2, skipped: 0 });
  expect(batchState(2)).toEqual(retained);
  expect(f.checks).toEqual([[1, 2, 3], [3]]);
  expect(queueState.merged).toEqual([1, 2, 3]);
  expect([...queueState.issues.values()].every(issue => issue.state === 'closed')).toBe(true);
});

function batchState(number: number) {
  const issue = queueState.issues.get(number)!;
  return readBodyState(issue.body, issue.html_url)!.deliveryVerification!;
}

it('recomposes against a changed live base before allowing any merge', async () => {
  const check = f.check.getMockImplementation()!;
  let moved = false;
  f.check.mockImplementation(async (...args) => {
    const result = await check(...args);
    expect(queueState.merged).toEqual([]);
    if (!moved) { moved = true; queueState.liveBase = 'f'.repeat(40); }
    return result;
  });
  expect(await run()).toMatchObject({ delivered: 3, skipped: 0 });
  expect(f.checks).toEqual([[1, 2, 3], [1, 2, 3]]);
  expect(batchState(1)).toMatchObject({ expectedBase: 'f'.repeat(40), batch: { candidate: f.check.mock.calls[1][2].merge, run: 'https://github.com/run/43' } });
});

it('stops without merging when a remaining live decision cannot be observed', async () => {
  const check = f.check.getMockImplementation()!;
  f.check.mockImplementation(async (...args) => {
    const result = await check(...args); queueState.failure = 'repos/maddevsio/i247/issues/2'; return result;
  });
  expect(await run()).toMatchObject({ delivered: 0, skipped: 3 });
  expect(f.checks).toEqual([[1, 2, 3]]);
  expect(queueState.merged).toEqual([]);
});
