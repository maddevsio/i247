import { expect, it, vi } from 'vitest';
import { add, edit, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import { readBodyState } from '../../src/publication/github-body.js';


import * as contextOwner from '../../src/delivery/delivery-queue-context.js';
import { actors } from '../fixtures/fixture.js';
import * as guard from '../../src/delivery/delivery-batch-guard.js';

it.each(['head', 'decision', 'closed', 'draft', 'base-ref'])('rechecks the other members after the first merge: %s', async change => {
  const transport = batchTransport(); add(1); add(2); add(3);
  transport.hooks.onMerge = pr => {
    if (!(pr === 1)) {
      return;
    }

    const third = queueState.pulls.get(3)!;
    if (change === 'head') third.head.sha = 'f'.repeat(40);
    if (change === 'decision') edit(3, state => { state.decisions[0].verdict = 'failed'; });
    if (change === 'closed') third.state = 'closed';
    if (change === 'draft') third.draft = true;
    if (change === 'base-ref') third.base.ref = 'other';
  };
  await withQueueRoot(async () => {
    const result = await run();
    expect(result.delivered).toBeGreaterThanOrEqual(1);
    const state = (number: number) => readBodyState(queueState.issues.get(number)!.body, queueState.issues.get(number)!.html_url)!;
    expect(state(1).deliveryVerification!.batch).toBeDefined();
    expect(state(2).deliveryVerification?.batch).toBeUndefined();
    if (change !== 'base-ref') expect(queueState.merged).not.toContain(3);
  });
});

it('stops after a delivered tree mismatch without merging the rest', async () => {
  const transport = batchTransport(); add(1); add(2); add(3); transport.mismatch();
  await withQueueRoot(async () => {
    expect(await run()).toMatchObject({ delivered: 1, skipped: 2 });
    expect(queueState.merged).toEqual([1]);
  });
});

it('refuses a changed delivered tree when advancing the batch base', async () => {
  const transport = batchTransport(); add(1); queueState.pulls.get(1)!.merged = true;
  queueState.pulls.get(1)!.merge_commit_sha = 'e'.repeat(40); transport.mismatch();
  const context = contextOwner.queueContext(queueState.config, 'example', actors.coordinator);
  expect(() => guard.nextBatchBase(context, { issue: 1, pr: 1, sha: 'a'.repeat(40), head: 'a'.repeat(40), baseRef: 'main', merge: 'c'.repeat(40), priority: 0, at: '' })).toThrow('Delivered tree differs');
});

it('preserves unexpected decision-observation failures', async () => {
  batchTransport(); add(1);
  const readiness = await import('../../src/delivery/delivery-queue-readiness.js');
  const context = contextOwner.queueContext(queueState.config, 'example', actors.coordinator);
  const check = vi.spyOn(readiness, 'requireQueueEvidence').mockImplementation(() => { throw new Error('observation failed'); });
  try {
    expect(() => guard.batchGuard(context, { base: 'b'.repeat(40), merge: '', ref: '', members: [
      { issue: 1, pr: 1, sha: queueState.pulls.get(1)!.head.sha, head: queueState.pulls.get(1)!.head.sha, baseRef: 'main', merge: '', priority: 0, at: '' },
    ] }, new Set(), 'b'.repeat(40))).toThrow('observation failed');
  } finally { check.mockRestore(); }
});
