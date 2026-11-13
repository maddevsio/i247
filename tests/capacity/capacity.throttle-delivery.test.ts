import { add, run, queueState } from '../fixtures/delivery-queue-fixture.js';
import { beforeEach, expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import { withThrottle } from '../../src/throttle/throttle-runtime.js';
import { actors } from '../fixtures/fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';

beforeEach(() => {
  queueState.config.projects.example.capacity.throttle = throttlePolicy();
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  vi.spyOn(capacity, 'capacitySnapshot').mockResolvedValue(throttleSnapshot(9));
});

it('stop forbids direct and queue delivery before merge preparation, push or merge', async () => {
  vi.mocked(capacity.capacitySnapshot).mockResolvedValue(throttleSnapshot(4));
  add(8); queueState.behind.add(8); queueState.prepareMerge = true;
  await withThrottle(queueState.config, 'example', async () => {
    expect(() => run()).toThrow('stop');
    expect(() => runTaskVerb(queueState.config, actors.coordinator, { command: 'deliver', projectId: 'example', issue: 8, pr: 8 })).toThrow('stop');
    expect(queueState.merged).toEqual([]); expect(queueState.parents.size).toBe(0);
  });
});

it('narrow drains at most one queue attempt, then permits the next explicit invocation', async () => {
  add(8); add(9);
  await withThrottle(queueState.config, 'example', async () => {
    expect(await run(10)).toMatchObject({ delivered: 1, remaining: 1 });
    expect(queueState.merged).toEqual([8]);
    expect(await run(10)).toMatchObject({ delivered: 1, remaining: 0 });
    expect(queueState.merged).toEqual([8, 9]);
  });
});
