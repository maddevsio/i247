import { expect, it, vi } from 'vitest';
import { add, queueState, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import * as contextOwner from '../../src/delivery/delivery-queue-context.js';
import { queueCandidates } from '../../src/delivery/delivery-queue-selection.js';
import { prepareBatch, publishBatch } from '../../src/delivery/delivery-batch-candidate.js';
import { actors } from '../fixtures/fixture.js';


it('retains an immutable candidate on retry and refuses a moved candidate ref', async () => {
  const transport = batchTransport(); add(1); add(2);
  await withQueueRoot(async () => {
    const context = contextOwner.queueContext(queueState.config, 'example', actors.coordinator);
    const batch = prepareBatch(context, queueCandidates(context).candidates, vi.fn())!;
    publishBatch(context, batch); publishBatch(context, batch);
    expect(transport.refs.size).toBe(1);
    transport.refs.set('refs/heads/' + batch.ref, 'a'.repeat(40));
    expect(() => publishBatch(context, batch)).toThrow('Batch ref changed');
  });
});

it('drops merged or nondefault-base PRs during admission', async () => {
  batchTransport(); add(1); add(2);
  queueState.pulls.get(1)!.merged = true; queueState.pulls.get(2)!.base.ref = 'other';
  await withQueueRoot(async () => {
    const context = contextOwner.queueContext(queueState.config, 'example', actors.coordinator), skipped = vi.fn();
    expect(prepareBatch(context, queueCandidates(context).candidates, skipped)).toBeNull();
    expect(skipped).toHaveBeenCalledTimes(2);
  });
});

