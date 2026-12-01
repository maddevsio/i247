import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as revisions from '../../src/ci/ci-merge-result.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { deliverAcceptedWorkflowBatch, stageAcceptedWorkflowDelivery } from '../../src/delivery/workflow-batch.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import * as approvals from '../../src/publication/workflow-decisions.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { actor, mockEvidence, setup, sha, transport, withBatchDelivery, work } from '../fixtures/workflow-implementation/batch-delivery.js';

vi.mock('node:child_process', { spy: true });
vi.mock('../../src/github/github-process.js', { spy: true });

it.each([new VerbRefusal('Approval withdrawn'), new GithubRateLimit('GitHub rate limited')])(
  'handles a premerge error without merging an unchecked batch member: %s', async error => {
    await withBatchDelivery(async ({ state, merges, closes, stage, deliver }) => {
      vi.mocked(approvals.checkWorkflowBatchApprovals).mockRejectedValueOnce(error);
      await stage();
      const outcome = deliver(1);
      if (error instanceof GithubRateLimit) {
        await expect(outcome).rejects.toThrow(error.message);
        expect(state.ref).toContain(work[2].prefix);
        expect(merges).toEqual([]);
      } else {
        await expect(outcome).resolves.toMatchObject({ status: 'delivered' });
        expect(state.ref).toBe('');
        expect(merges).toEqual([2]);
        expect(closes).toEqual([872]);
      }
    });
  },
);

it('drops the tested batch if the base moves before the first merge', async () => {
  await withBatchDelivery(async ({ state, merges, closes, items, stage, deliver }) => {
    vi.mocked(revisions.observeBaseBranch).mockReturnValue(sha('d'));
    vi.mocked(revisions.observeMergeResult).mockImplementation((_root, input) => ({
      head: input.sha!, base: sha('d'), merge: items[0].approval.tested, ref: 'main', pr: Number(input.pr),
    }));
    await stage();
    await expect(deliver()).resolves.toMatchObject({ status: 'stale' });
    expect({ merges, closes, ref: state.ref }).toEqual({ merges: [], closes: [], ref: '' });
  });
});

it('recovers completed delivery when STOP interrupts cleanup and the batch ref is already gone', async () => {
  await withStartupFixture(async fixture => {
    const { path, config } = fixture;
    const { items, repository, writer } = await setup(fixture);
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      const { state, write, merges, closes } = transport(repository, writer, () => {
        if (closes.length === work.length) database.exec('INSERT INTO management_stop VALUES (1, 1)');
      });
      mockEvidence(state);
      state.pausesAfterClose = true;
      for (const item of items) await stageAcceptedWorkflowDelivery(path, actor, item);
      await expect(deliverAcceptedWorkflowBatch(path, actor, items[0])).rejects.toThrow('STOP is active');
      expect(merges).toEqual([1, 2, 3]);
      expect(closes).toEqual([871, 872, 873]);
      database.exec('DELETE FROM management_stop');
      state.ref = '';
      write.mockClear();
      await expect(deliverAcceptedWorkflowBatch(path, actor, items[2])).resolves.toMatchObject({ status: 'delivered' });
      expect(write).not.toHaveBeenCalled();
      expect(database.prepare('SELECT plan FROM workflow_batch_plan').get()).toBeUndefined();
    } finally { database.close(); }
  });
});

it.each(['rejected', 'rate limited', 'response lost'] as const)('recovers a batch dispatch that was %s', async outcome => {
  await withBatchDelivery(async ({ config, state, write, merges, closes, stage, deliver }) => {
    const dispatch = write.getMockImplementation()!;
    write.mockImplementation((...call) => {
      if (call[1][0] !== 'workflow') return dispatch(...call);
      if (outcome === 'rejected') throw Object.assign(new Error('Dispatch rejected'), { stderr: 'workflow is unavailable (HTTP 422)' });
      if (outcome === 'rate limited') throw new GithubRateLimit('GitHub rate limited');
      dispatch(...call);
      throw new Error('GitHub accepted the request before the connection closed');
    });
    await stage();
    if (outcome === 'response lost') {
      await expect(deliver()).rejects.toThrow('connection closed');
      expect(merges).toEqual([]);
      expect(state.ref).toContain(work[2].prefix);
    }
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    const count = outcome === 'response lost' ? work.length : 1;
    expect(merges).toEqual(work.slice(0, count).map(item => item.pr));
    expect(closes).toEqual(work.slice(0, count).map(item => item.issue));
    expect(write.mock.calls.filter(([, args]) => args[0] === 'workflow')).toHaveLength(1);
    expect(state.ref).toBe('');
    const marker = join(config.root, config.delivery.queue.stateDirectory, `${work[2].prefix}.batch-dispatch`);
    expect(existsSync(marker)).toBe(outcome === 'response lost');
  });
});
