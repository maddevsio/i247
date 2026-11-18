import { beforeEach, expect, it } from 'vitest';
import { add, queueState, run, withQueueRoot } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import * as ci from '../../src/ci/ci.js';
import { deliverQueue } from '../../src/delivery/deliver-queue.js';

beforeEach(() => {
  const role = queueState.config.roles.coordinator;
  role.permissions = [...new Set([...role.permissions, 'delivery.execute' as const])];
});

function configure(strategy: 'serial' | 'batch', freshness?: 'merge-result' | 'head-contains-base') {
  const project = queueState.config;
  project.delivery = { ...project.delivery, strategy, ...(freshness ? { freshness } : {}), batch: { max: 3 } };
  return project;
}

it('keeps explicit serial single-PR while a retained batch cap of 3 remains configured', async () => {
  configure('serial', 'merge-result');
  add(1); add(2);
  expect(await run()).toMatchObject({ delivered: 2 });
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(2);
}, 15000);

it('falls back to the documented default cap when optional batch state is absent', async () => {
  batchTransport();
  const project = queueState.config;
  delete (project.delivery as { batch?: { max: number } }).batch;
  add(1); add(2);
  expect(await run()).toMatchObject({ delivered: 2 });
}, 15000);

it('explicit batch honors the retained cap for an authorized alternative delivery role', async () => {
  const transport = batchTransport();
  const project = configure('batch', 'merge-result');
  project.githubReadiness!.delivery = project.delivery;
  project.roles.shipper = { ...project.roles.coordinator, permissions: ['github.update', 'delivery.execute'] };
  add(1); add(2); add(3);
  await withQueueRoot(async () => {
    expect(await deliverQueue(project, 'example', { role: 'shipper', sessionId: 'delivery-session' })).toMatchObject({ delivered: 3 });
    expect(transport.runs).toHaveLength(1);
  });
}, 15000);

it('keeps head-contains-base serial even when batch strategy is configured', async () => {
  configure('batch');
  add(1); add(2);
  expect(await run()).toMatchObject({ delivered: 2 });
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(2);
}, 15000);
