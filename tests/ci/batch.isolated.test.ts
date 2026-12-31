import * as writers from '../../src/publication/issue-writer.js';
import { expect, it, vi } from 'vitest';
import { add, queueState } from '../fixtures/delivery-queue-fixture.js';
import { execFileSync } from 'node:child_process';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import * as ci from '../../src/ci/ci.js';
import * as batchOwner from '../../src/ci/batch.js';
import { queueContext as observeQueue } from '../../src/delivery/queue-context.js';
import * as selection from '../../src/delivery/queue-selection.js';
import { prepareBatch } from '../../src/delivery/batch-candidate.js';
import { actors } from '../fixtures/fixture.js';
import * as fs from 'node:fs';

import * as snapshots from '../fixtures/ci-evidence.js';
import * as priorityRetries from '../../src/ci/priority-retry.js';

vi.mock('node:fs', async original => ({ ...await original<typeof fs>() }));

async function preparedBatch(action: (context: ReturnType<typeof observeQueue>, batch: NonNullable<ReturnType<typeof prepareBatch>>, transport: ReturnType<typeof batchTransport>) => Promise<void>) {
  const transport = batchTransport(); add(1); add(2);
  const context = observeQueue(queueState.config, 'example', actors.coordinator);
  const batch = prepareBatch(context, selection.queueCandidates(context).candidates, vi.fn())!;
  await action(context, batch, transport);
}

it.each(['success', 'unavailable'] as const)('reuses observed CI or retained intent with precedence disabled: %s', async status => {
  await preparedBatch(async (context, batch, transport) => {
    context.project.ci.precedence = 'never';
    if (status === 'unavailable') {
      const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
      vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => ({ ...observe(config, request), status: 'no-run' }));
      context.project.delivery.queue.ciWaitTimeoutMs = 1;
    }
    for (let attempt = 0; attempt < 2; attempt++) expect((await batchOwner.batchCi(context, batch)).status).toBe(status);
    expect(transport.runs).toHaveLength(1);
  });
});

it.each(['workflow', 'repository', 'disk'])('refuses unavailable dispatch requirements: %s', async field => {
  await preparedBatch(async (context, batch, transport) => {
    const original = fs.writeFileSync;
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation((path, data, options) => {
      if (field === 'disk' && String(path).endsWith('.batch-dispatch')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      return original(path, data, options);
    });
    if (field !== 'disk') {
      const observe = vi.mocked(ci.ciSnapshot).getMockImplementation()!;
      vi.mocked(ci.ciSnapshot).mockImplementation((config, request) => ({ ...observe(config, request), [field]: null }));
    }
    try { await expect(batchOwner.batchCi(context, batch)).rejects.toThrow(field === 'disk' ? 'disk full' : 'workflow is unavailable'); }
    finally { write.mockRestore(); }
    expect(transport.runs).toHaveLength(0);
  });
});

it('drains the batch SHA retries when queued CI fails between observations', async () => {
  await preparedBatch(async (context, batch, transport) => {
    vi.useFakeTimers();
    const evidence = snapshots.nativeCiEvidence();
    const initial = snapshots.queuedCiEvidence();
    vi.mocked(ci.ciSnapshot).mockReturnValueOnce(initial).mockReturnValue({ ...evidence, status: 'failure',
      run: { ...evidence.run, status: 'completed', conclusion: 'failure' },
      jobs: evidence.jobs.map(job => ({ ...job, status: 'completed', conclusion: 'failure' })) });
    priorityRetries.recordDisplacedRun(context.config, batch.merge, 99);
    transport.displaced.add(99);
    const waiting = batchOwner.batchCi(context, batch);
    expect(transport.retries).toEqual([]);
    await vi.advanceTimersByTimeAsync(context.project.delivery.queue.ciPollIntervalMs);
    expect(await waiting).toMatchObject({ status: 'failure' });
    expect(batch.merge).not.toBe(batch.members[0].head);
    const path = `${context.project.root}/${context.project.delivery.queue.stateDirectory}/${batch.merge}-99.ci-retry`;
    expect(JSON.parse(fs.readFileSync(path, 'utf8')) as unknown).toHaveProperty('phase', 'retry-uncertain');
    expect((await batchOwner.batchCi(context, batch)).status).toBe('failure');
    expect(transport.retries).toEqual([99]);
  });
});


it.each(['shared-pr', 'invalid-title'] as const)('validates dispatch identity before retaining intent: %s', async mode => {
  await preparedBatch(async (context, batch, transport) => {
    if (mode === 'shared-pr') batch.members[1].pr = batch.members[0].pr;
    else batch.ref = 'invalid\nref';
    const marker = `${context.project.root}/${context.project.delivery.queue.stateDirectory}/${batch.merge}.batch-dispatch`;
    if (mode === 'invalid-title') {
      await expect(batchOwner.batchCi(context, batch)).rejects.toThrow('Invalid candidate title identity');
      expect(fs.existsSync(marker)).toBe(false);
      expect(transport.runs).toHaveLength(0);
    } else {
      expect((await batchOwner.batchCi(context, batch)).status).toBe('success');
      expect(transport.runs).toHaveLength(1);
      expect(JSON.parse(fs.readFileSync(marker, 'utf8'))).toHaveProperty('members.length', 2);
    }
  });
});

it.each(['unchanged', 'changed', 'conflicting', 'unreadable'])('rechecks every batch member after writer lock acquisition: %s', async routing => {
  await preparedBatch(async (context, batch, transport) => {
    context.config.policy.labelPrefix = 'alpha:';
    context.config.policy.taskReadyLabel = 'alpha:ready';
    context.project.ci.precedence = 'never';
    for (const member of batch.members) queueState.pulls.get(member.pr)!.body = `Closes #${member.issue}`;
    let acquired = false;
    const read = vi.mocked(execFileSync).getMockImplementation()!;
    const verified: string[] = [];
    vi.mocked(execFileSync).mockImplementation((command, args, options) => {
      const number = /\/issues\/(\d+)\/labels\?/.exec(String(args?.[1]))?.[1];
      if (!number) return read(command, args, options);
      verified.push(`${acquired}:${number}`);
      const labels = ['alpha:ready', 'alpha:i247-active'];
      if (acquired && number === '2') {
        if (routing === 'unreadable') throw new Error('fixture routing unavailable');
        if (routing === 'changed') return JSON.stringify([{ name: 'beta:ready' }]);
        if (routing === 'conflicting') labels.push('beta:ready');
      }
      return JSON.stringify(labels.map(name => ({ name })));
    });
    const withWriter = writers.withIssueWriter;
    const lock = vi.spyOn(writers, 'withIssueWriter').mockImplementation((repository, issue, operation) =>
      withWriter(repository, issue, () => { acquired = true; return operation(); }));
    try {
      if (routing === 'unchanged') expect((await batchOwner.batchCi(context, batch)).status).toBe('success');
      else await expect(batchOwner.batchCi(context, batch)).rejects.toThrow(routing === 'unreadable' ? 'Cannot verify complete ownership' : 'routing owners');
      expect(verified).toEqual(['false:1', 'false:2', 'true:1', 'true:2']);
      expect(transport.runs).toHaveLength(routing === 'unchanged' ? 1 : 0);
      const marker = `${context.project.root}/${context.project.delivery.queue.stateDirectory}/${batch.merge}.batch-dispatch`;
      expect(fs.existsSync(marker)).toBe(routing === 'unchanged');
    } finally { lock.mockRestore(); }
  });
});
