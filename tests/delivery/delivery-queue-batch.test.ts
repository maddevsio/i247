import { localDeliveries } from '../../src/delivery/delivery-marker.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { add, edit, queueState, run } from '../fixtures/delivery-queue-fixture.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { batchQueueFixture } from '../fixtures/batch-queue-fixture.js';
import { VerbRefusal } from '../../src/cli/verb-refusal.js';
import * as githubProcess from '../../src/github/github-process.js';
let f: ReturnType<typeof batchQueueFixture>;
beforeEach(() => { f = batchQueueFixture(); });
afterEach(() => { vi.restoreAllMocks(); f.temp.remove(); });

it('runs candidate CI once and publishes three guarded deliveries in queue order', async () => {
  expect(await run()).toMatchObject({ delivered: 3, skipped: 0 });
  expect(f.checks).toEqual([[1, 2, 3]]); expect(queueState.merged).toEqual([1, 2, 3]);
  const observations = f.deliver.mock.calls.map(call => call[4]!);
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
  expect(result.entries.find(entry => entry.pr === 2)!.next).toContain('worker-two: unit regression; https://github.com/run/42');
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

it.each([undefined, { status: 'mismatch', mergeCommit: null }, { status: 'matched', mergeCommit: null }])('stops subsequent merges after unverified post-merge evidence %j', async verification => {
  f.deliver.mockReturnValueOnce({ verification } as ReturnType<typeof f.deliver>);
  const result = await run();
  expect(result).toMatchObject({ delivered: 1, skipped: 2 });
  expect(result.entries[0].next).toContain('Unverified batch');
  expect(f.deliver).toHaveBeenCalledTimes(1);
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
  f.check.mockImplementation(async () => ({ ...nativeCiEvidence(), status: 'failure', jobs: [], reason: 'required_jobs_failed' }));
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
