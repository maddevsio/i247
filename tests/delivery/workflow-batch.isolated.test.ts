import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as ci from '../../src/ci/ci.js';
import { workflowDatabasePath } from '../../src/config/state/workflow-migrations.js';
import { deliverAcceptedWorkflowBatch, stageAcceptedWorkflowDelivery } from '../../src/delivery/workflow-batch.js';
import { batchReady } from '../../src/delivery/workflow-batch-state.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import * as forge from '../../src/pr/pr-observation.js';
import * as approvals from '../../src/publication/workflow-decisions.js';
import { finishQueueAssignment } from '../../src/runtime/management-queue-state.js';
import { managementKey, recordWorkflowCandidate } from '../../src/runtime/management-state.js';
import { nativeCiEvidence } from '../fixtures/fixture.js';
import { withStartupFixture } from '../fixtures/onboarding/startup.js';
import { actor, mockEvidence, setup, sha, transport, withBatchDelivery, work } from '../fixtures/workflow-implementation/batch-delivery.js';

vi.mock('node:child_process', { spy: true });
vi.mock('../../src/github/github-process.js', { spy: true });

it('tests one exact batch, honors STOP after the first closure, and resumes without duplicate writes', async () => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    const { path, config } = fixture;
    const database = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(workflowDatabasePath(config));
    try {
      const { state, read, write, merges, closes } = transport(repository, writer, () => database.exec('INSERT INTO management_stop (id, stopped) VALUES (1, 1)'));
      mockEvidence(state);
      for (const item of items) expect(await stageAcceptedWorkflowDelivery(path, actor, item)).toBe(true);
      state.pausesAfterClose = true;
      await expect(deliverAcceptedWorkflowBatch(path, actor, items[0])).rejects.toThrow('STOP is active');
      expect(merges).toEqual([1]);
      expect(closes).toEqual([871]);
      database.exec('DELETE FROM management_stop');
      state.pausesAfterClose = false;
      const readPull = read.getMockImplementation()!;
      read.mockImplementation(endpoint => endpoint.endsWith('/pulls/1')
        ? { ...readPull(endpoint) as object, merge_commit_sha: null } : readPull(endpoint));
      await expect(deliverAcceptedWorkflowBatch(path, actor, items[1])).rejects.toThrow('no longer matches its receipt');
      expect(merges).toEqual([1]);
      expect(closes).toEqual([871]);
      read.mockImplementation(readPull);
      for (const item of items) await expect(deliverAcceptedWorkflowBatch(path, actor, item)).resolves.toMatchObject({ status: 'delivered' });
      expect(merges).toEqual([1, 2, 3]);
      expect(closes).toEqual([871, 872, 873]);
      const runs = write.mock.calls.filter(([, args]) => args[0] === 'workflow');
      expect(runs).toHaveLength(1);
      expect(runs[0][1]).toContain(`expected_sha=${work[2].prefix}`);
      expect(state.ref).toBe('');
      expect(database.prepare('SELECT DISTINCT batch_candidate, batch_run, completed FROM workflow_delivery').all()).toEqual([
        { batch_candidate: work[2].prefix, batch_run: nativeCiEvidence().run!.html_url, completed: 1 },
      ]);
    } finally { database.close(); }
  });
});

it.each([
  { draft: 2, ciFailed: false, stages: 2 },
  { draft: 0, ciFailed: true, stages: 3 },
])('uses independent serial CI when a draft prevents composition or batch CI fails (%o)', async ({ draft, ciFailed, stages }) => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    const { path } = fixture;
    const { state, merges, closes } = transport(repository, writer, vi.fn());
    mockEvidence(state);
    Object.assign(state, { draft, ciFailed });
    for (const item of items.slice(0, stages)) await stageAcceptedWorkflowDelivery(path, actor, item);
    await expect(deliverAcceptedWorkflowBatch(path, actor, items[0])).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1]);
    expect(closes).toEqual([871]);
    expect(state.dispatched).toBe(ciFailed);
    expect(state.ref).toBe('');
  });
});

it('retains one-candidate delivery when the configured batch limit is one', async () => {
  await withStartupFixture(async fixture => {
    const { items } = await setup(fixture);
    fixture.config.delivery.batch = { max: 1 };
    writeFileSync(fixture.path, stringify(fixture.config));
    expect(await stageAcceptedWorkflowDelivery(fixture.path, actor, items[0])).toBe(false);
  });
});

it('caps a batch after filtering a candidate whose decision revision is stale', async () => {
  await withStartupFixture(async fixture => {
    const { items, repository, writer } = await setup(fixture);
    fixture.config.delivery.batch = { max: 2 };
    writeFileSync(fixture.path, stringify(fixture.config));
    const { state, merges } = transport(repository, writer, vi.fn());
    mockEvidence(state);
    const stale = { ...items[0], approval: { ...items[0].approval, tested: sha('d') } };
    for (const item of [stale, ...items.slice(1)]) await stageAcceptedWorkflowDelivery(fixture.path, actor, item);
    await expect(deliverAcceptedWorkflowBatch(fixture.path, actor, items[1])).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([2, 3]);
  });
});

it.each([
  { evidence: { status: 'unavailable' as const, reason: 'checks_unavailable' }, message: 'Batch CI unavailable' },
  { evidence: { tested_sha: sha('e') }, message: 'does not identify the retained batch candidate' },
])('retains the batch without merging when CI cannot authorize delivery: $message', async ({ evidence, message }) => {
  await withBatchDelivery(async ({ state, merges, closes, items, stage, deliver }) => {
    await stage(items.slice(0, 2));
    vi.mocked(ci.ciSnapshot).mockReturnValue({ ...nativeCiEvidence(), ...evidence });
    await expect(deliver()).rejects.toThrow(message);
    expect({ ref: state.ref, merges, closes }).toEqual({ ref: `refs/heads/i247/batch/${work[1].prefix}`, merges: [], closes: [] });
  });
});

it('refuses staging after the assigned queue slot has been released', async () => {
  await withStartupFixture(async fixture => {
    const { config, path } = fixture;
    expect(batchReady(config, path, 'management')).toEqual([]);
    const { items } = await setup(fixture);
    await finishQueueAssignment(config, managementKey(path), items[0].assignment);
    await expect(stageAcceptedWorkflowDelivery(path, actor, items[0])).rejects.toThrow('active queue slot');
    expect(batchReady(config, path, 'management')).toEqual([]);
  });
});

it('keeps head-based CI on the guarded serial route even with batching configured', async () => {
  await withBatchDelivery(async ({ config, path, items, write, merges, closes, deliver }) => {
    config.delivery.freshness = 'head-contains-base';
    writeFileSync(path, stringify(config));
    const item = items[0];
    const admission = vi.mocked(approvals.checkWorkflowDeliveryAdmission);
    const accepted = await admission(path, item.assignment, item.candidate);
    admission.mockResolvedValue({ ...accepted, ci: { ...accepted.ci, tested: item.candidate.head } });
    const behind = vi.spyOn(forge, 'baseBehind').mockReturnValue(1);
    expect(await stageAcceptedWorkflowDelivery(path, actor, item)).toBe(false);
    await expect(deliver()).resolves.toMatchObject({ status: 'blocked' });
    expect(write).not.toHaveBeenCalled();
    behind.mockReturnValue(0);
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    expect({ merges, closes }).toEqual({ merges: [1], closes: [871] });
    expect(write.mock.calls.map(([, args]) => args[0])).toEqual(['pr', 'issue']);
    config.delivery.freshness = 'merge-result';
    delete config.githubReadiness;
    writeFileSync(path, stringify(config));
    await expect(deliver()).rejects.toThrow('configured GitHub repository');
  });
});

it('falls back to a guarded single delivery after the configured cap is reduced', async () => {
  await withBatchDelivery(async ({ config, path, state, merges, closes, stage, deliver }) => {
    await stage();
    config.delivery.batch = { max: 1 };
    writeFileSync(path, stringify(config));
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    expect({ merges, closes, dispatched: state.dispatched }).toEqual({ merges: [1], closes: [871], dispatched: false });
  });
});

it.each(['duplicate', 'foreign', 'eligible'])('enforces the cap when another candidate is %s', async kind => {
  await withBatchDelivery(async ({ config, path, state, merges, items, stage, deliver }) => {
    config.delivery.batch = { max: 2 };
    writeFileSync(path, stringify(config));
    const middle = items[1];
    const worker = { threadId: `worker-${middle.assignment.issue}`, environment: 'fixture' };
    const candidate = kind === 'duplicate' ? items[0].candidate : { ...middle.candidate, repository: 'other/target' };
    if (kind !== 'eligible') {
      items[1] = { ...middle, candidate: await recordWorkflowCandidate(config, managementKey(path), middle.assignment, worker, candidate) };
    }
    await stage();
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1, kind === 'eligible' ? 2 : 3]);
    expect(state.dispatched).toBe(true);
  });
});

it.each([new VerbRefusal('Missing independent approval'), new Error('GitHub transport unavailable')])(
  'handles an admission error without admitting the affected candidate: %s', async error => {
    await withBatchDelivery(async ({ state, merges, stage, deliver }) => {
      await stage();
      vi.mocked(approvals.checkWorkflowDeliveryAdmission).mockRejectedValueOnce(error);
      if (error instanceof VerbRefusal) {
        await expect(deliver(1)).resolves.toMatchObject({ status: 'delivered' });
        expect(merges).toEqual([2, 3]);
      } else {
        await expect(deliver(1)).rejects.toThrow(error.message);
        expect(merges).toEqual([]);
        expect(state.ref).toBe('');
      }
    });
  },
);

it.each([0, 1])('falls back to single delivery when %i candidate composes cleanly', async available => {
  await withBatchDelivery(async ({ state, merges, stage, deliver }) => {
    const git = vi.mocked(execFileSync).getMockImplementation()!;
    vi.mocked(execFileSync).mockImplementation((command, args, options) => {
      if (args?.[0] === 'merge-tree' && (available === 0 || args.at(-1) !== work[0].head)) {
        throw Object.assign(new Error('Merge conflict'), { status: 1 });
      }
      return git(command, args, options);
    });
    await stage();
    await expect(deliver()).resolves.toMatchObject({ status: 'delivered' });
    expect(merges).toEqual([1]);
    expect(state.dispatched).toBe(false);
  });
});

it('preserves an unexpected Git composition failure and leaves the forge untouched', async () => {
  await withBatchDelivery(async ({ write, stage, deliver }) => {
    vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('Git fetch unavailable'); });
    await stage();
    await expect(deliver()).rejects.toThrow('Git fetch unavailable');
    expect(write).not.toHaveBeenCalled();
  });
});
