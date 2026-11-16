import { expect, it } from 'vitest';
import { add, queueState, run } from '../fixtures/delivery-queue-fixture.js';
import { batchTransport } from '../fixtures/delivery-batch-fixture.js';
import * as ci from '../../src/ci/ci.js';

it('keeps explicit serial single-PR while a retained batch cap of 3 remains configured', async () => {
  const project = queueState.config.projects.example;
  project.delivery = { ...project.delivery, strategy: 'serial', freshness: 'merge-result', batch: { max: 3 } };
  add(1); add(2);
  expect(await run()).toMatchObject({ delivered: 2 });
  expect(ci.ciSnapshot).toHaveBeenCalledTimes(2);
});

it('falls back to the documented default cap when optional batch state is absent', async () => {
  batchTransport();
  const project = queueState.config.projects.example;
  delete (project.delivery as { batch?: { max: number } }).batch;
  add(1); add(2);
  expect(await run()).toMatchObject({ delivered: 2 });
});
