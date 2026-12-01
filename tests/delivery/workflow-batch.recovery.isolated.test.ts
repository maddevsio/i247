import * as ci from '../../src/ci/ci.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { existsSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { expect, it, vi } from 'vitest';
import * as revisions from '../../src/ci/ci-merge-result.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { deliverAcceptedWorkflowBatch, stageAcceptedWorkflowDelivery } from '../../src/delivery/workflow-batch.js';
import { GithubRateLimit } from '../../src/github/github-process.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import * as forge from '../../src/pr/pr-observation.js';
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


it.each(['fresh', 'expired'] as const)('releases a stalled batch with a %s dispatch marker without sending it again', async markerAge => {
  await withBatchDelivery(async ({ config, path, state, write, merges, closes, stage, deliver }) => {
    const timeout = 30;
    config.delivery.queue.ciWaitTimeoutMs = timeout;
    writeFileSync(path, stringify(config));
    const execute = write.getMockImplementation()!;
    write.mockImplementation((...call) => {
      if (call[1][0] === 'workflow') throw new Error('Connection closed before a run was visible');
      return execute(...call);
    });
    await stage();

    vi.useFakeTimers();
    try {
      await expect(deliver()).rejects.toThrow('Connection closed');
      expect(merges).toEqual([]);
      const marker = join(config.root, config.delivery.queue.stateDirectory, `${work[2].prefix}.batch-dispatch`);
      const created = new Date(Date.now() - (markerAge === 'expired' ? timeout : 0));
      utimesSync(marker, created, created);

      const recovery = deliver(1);
      if (markerAge === 'fresh') await vi.advanceTimersByTimeAsync(timeout);
      await expect(recovery).resolves.toMatchObject({ status: 'delivered' });
      expect({ merges, closes, ref: state.ref }).toEqual({ merges: [2], closes: [872], ref: '' });
      expect(write.mock.calls.filter(([, args]) => args[0] === 'workflow')).toHaveLength(1);
      expect(existsSync(marker)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});


it('clears a cancelled batch and delivers the requested candidate through its serial check', async () => {
  await withBatchDelivery(async ({ state, write, merges, closes, stage, deliver }) => {
    vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), status: 'cancelled', reason: 'cancellation_cause_unknown' });
    await stage();
    await expect(deliver(1)).resolves.toMatchObject({ status: 'delivered' });
    expect({ merges, closes, ref: state.ref }).toEqual({ merges: [2], closes: [872], ref: '' });
    expect(write.mock.calls.filter(([, args]) => args[0] === 'workflow')).toHaveLength(0);
  });
});

it('rejects a base advance at the batch push boundary and never merges that prefix', async () => {
  await withBatchDelivery(async ({ items, state, write, merges, closes, stage, deliver }) => {
    state.pushRace = sha('d');
    await stage();
    await expect(deliver()).rejects.toThrow('Batch prefix push refused or uncertain');
    const [, args] = write.mock.calls.find(([, call]) => String(call.at(-1)).endsWith(':refs/heads/main'))!;
    expect(args).toContain(`--force-with-lease=refs/heads/main:${items[0].approval.base}`);
    expect(args.at(-1)).toBe(`${work[0].prefix}:refs/heads/main`);
    expect({ merges, closes, base: state.base }).toEqual({ merges: [], closes: [], base: sha('d') });
  });
});

it.each([
  { boundary: 'lost push response', pr: 2, expectedError: 'Batch prefix push refused or uncertain' },
  { boundary: 'lagging PR readback', pr: 1, expectedError: 'waiting for GitHub PR merge readback' },
  { boundary: 'base advanced during PR readback', pr: 1, expectedError: 'waiting for GitHub PR merge readback' },
  { boundary: 'incomplete commit verification', pr: 1, expectedError: 'merge-parent verification unknown' },
])('recovers a landed prefix after $boundary without duplicate pushes or checks', async ({ boundary, pr, expectedError }) => {
  await withBatchDelivery(async ({ state, write, merges, closes, stage, deliver, read }) => {
    const advanced = boundary === 'base advanced during PR readback';
    const lagging = boundary === 'lagging PR readback' || advanced;
    const observe = read.getMockImplementation()!;
    if (lagging) state.lagMerge = pr;
    if (boundary === 'lost push response') state.lostMerge = pr;
    if (boundary === 'incomplete commit verification') {
      read.mockImplementation(endpoint => {
        if (merges.length && endpoint.endsWith(`/commits/${work[0].prefix}`)) throw new Error('Commit readback unavailable');
        return observe(endpoint);
      });
    }
    await stage();
    await expect(deliver()).rejects.toThrow(expectedError);
    if (advanced) {
      state.base = sha('d');
      const ancestry = vi.spyOn(forge, 'baseBehind').mockReturnValue(0);
      await expect(deliver(1)).rejects.toThrow(expectedError);
      expect(ancestry).toHaveBeenCalledWith(expect.any(Object), { head: { sha: state.base }, base: { sha: work[0].prefix } }, true);
    } else if (lagging) await expect(deliver(1)).rejects.toThrow(expectedError);
    expect(merges).toEqual(work.slice(0, pr).map(item => item.pr));
    expect(closes).toEqual(work.slice(0, pr - 1).map(item => item.issue));

    state.lagMerge = 0;
    read.mockImplementation(observe);
    await expect(deliver(advanced ? 0 : 2)).resolves.toMatchObject({ status: 'delivered' });
    const expected = advanced ? work.slice(0, 1) : work;
    expect(merges).toEqual(expected.map(item => item.pr));
    expect(closes).toEqual(expected.map(item => item.issue));
    expect(state.base).toBe(advanced ? sha('d') : work[2].prefix);
    const commands = write.mock.calls.map(([, args]) => args);
    expect(commands.filter(args => String(args.at(-1)).endsWith(':refs/heads/main'))).toHaveLength(expected.length);
    expect(commands.filter(([verb]) => verb === 'workflow')).toHaveLength(1);
  });
});

it.each(['protected base', 'wrong prefix parents'])('uses serial admission when batch delivery encounters %s', async boundary => {
  await withBatchDelivery(async ({ state, merges, stage, deliver, read, write }) => {
    state.protectedBase = boundary === 'protected base';
    const observe = read.getMockImplementation()!;
    read.mockImplementation(endpoint => boundary === 'wrong prefix parents' && endpoint.endsWith(`/commits/${work[0].prefix}`)
      ? { ...observe(endpoint) as object, parents: [{ sha: sha('d') }, { sha: work[0].head }] } : observe(endpoint));
    await stage();
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1]);
    expect(write.mock.calls.some(([, args]) => String(args.at(-1)).endsWith(':refs/heads/main'))).toBe(false);
  });
});


it.each`
  report
  ${'remote rejected'}
  ${'rejected'}
  ${'remote failure'}
  ${'unsupported atomic push'}
`('handles a Git push status of $report for the unchanged base', async ({ report }) => {
  await withBatchDelivery(async ({ state, write, merges, closes, stage, deliver, items }) => {
    const push = write.getMockImplementation()!;
    write.mockImplementation((...call) => {
      const args = call[1];
      if (!String(args.at(-1)).endsWith(':refs/heads/main')) return push(...call);
      expect(args).toContain('--porcelain');
      if (report === 'unsupported atomic push') {
        throw Object.assign(new Error('git push failed'), { stderr: 'fatal: the receiving end does not support --atomic push\n' });
      }
      throw Object.assign(new Error('git push failed'), {
        stdout: `To https://github.com/team/target.git\n!\t${work[0].prefix}:refs/heads/main\t[${report}] (pre-receive hook declined)\nDone\n`,
      });
    });
    await stage();
    if (report === 'remote failure') {
      await expect(deliver()).rejects.toThrow('Batch prefix push refused or uncertain');
      expect({ merges, closes, base: state.base }).toEqual({ merges: [], closes: [], base: items[0].approval.base });
      expect(state.ref).toContain(work[2].prefix);
    } else {
      await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
      expect(state.ref).toBe('');
      expect(merges).toEqual([items[0].candidate.pr]);
      expect(closes).toEqual([items[0].assignment.issue]);
      expect(write.mock.calls.filter(([, args]) => args[0] === 'pr')).toHaveLength(1);
    }
  });
});
