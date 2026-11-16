import { commandReceipt, finishCommand, refuseUnfinishedCommand } from '../../src/cli/command-receipt.js';
import { refusePendingPublication } from '../../src/publication/github-body.js';
import { canonicalState } from '../fixtures/github-fixture.js';
import { actors, candidateSha } from '../fixtures/fixture.js';
import { expect, it, vi } from 'vitest';
import { waitForAdmission } from '../../src/runtime/retry-command.js';
import { AdmissionBusy, VerbRefusal } from '../../src/model/verb-refusal.js';

it('reobserves admission until a foreign receipt completes, reporting the wait once', async () => {
  let now = 0;
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const operation = vi.fn().mockRejectedValueOnce(new AdmissionBusy('receipt pending')).mockImplementationOnce(() => { throw new AdmissionBusy('publication pending'); }).mockResolvedValue('published');
  const pause = vi.fn(async (ms: number) => { now += ms; });
  expect(await waitForAdmission(operation, { now: () => now, pause })).toBe('published');
  expect(operation).toHaveBeenCalledTimes(3);
  expect(pause.mock.calls).toEqual([[1000], [1000]]);
  expect(stderr).toHaveBeenCalledOnce();
});

it('bounds contention at two minutes and preserves the final diagnostic', async () => {
  let now = 0;
  const busy = new AdmissionBusy('owner must finish');
  const pause = vi.fn(async (ms: number) => { now += ms; });
  await expect(waitForAdmission(() => { throw busy; }, { now: () => now, pause })).rejects.toBe(busy);
  expect(now).toBe(120000);
  expect(pause).toHaveBeenCalledTimes(120);
});

it('does not retry ordinary refusals, uncertain effects or programming errors', async () => {
  for (const error of [new VerbRefusal('uncertain publication; retry explicitly'), new Error('bug')]) {
    const operation = vi.fn(() => { throw error; });
    await expect(waitForAdmission(operation)).rejects.toBe(error);
    expect(operation).toHaveBeenCalledOnce();
  }
});

it.each(['receipt', 'publication'])('waits for the real %s admission decision to clear', async kind => {
  const state = canonicalState();
  const receipt = commandReceipt(actors.implementer, { verb: 'task-impl', issue: 8, pr: 17, head: candidateSha, alias: 'implementer-8', recovery: 'Retry original result' }, {}, state.updatedAt);
  state.requests.push(receipt);
  if (kind === 'publication') {
    finishCommand(receipt, state.updatedAt, 0);
    receipt.publication = { pr: 17, sha: candidateSha, workCycle: 1, status: 'pending', error: null };
  }
  const operation = vi.fn(() => kind === 'receipt' ? refuseUnfinishedCommand(state, actors.reviewer) : refusePendingPublication(state));
  const pause = async () => {
    finishCommand(receipt, state.updatedAt, 0);
    if (receipt.publication) receipt.publication.status = 'published';
  };
  await waitForAdmission(operation, { now: () => 0, pause });
  expect(operation).toHaveBeenCalledTimes(2);
});
