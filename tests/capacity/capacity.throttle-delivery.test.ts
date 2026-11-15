import { add, run, queueState } from '../fixtures/delivery-queue-fixture.js';
import { beforeEach, expect, it, vi } from 'vitest';
import * as capacity from '../../src/capacity/capacity.js';
import { withThrottle } from '../../src/throttle/throttle-runtime.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';

beforeEach(() => {
  queueState.config.projects.example.capacity.throttle = throttlePolicy();
  vi.spyOn(Date, 'now').mockReturnValue(throttleNow);
  vi.spyOn(capacity, 'capacitySnapshot').mockResolvedValue(throttleSnapshot(9));
});

it('quota stop emits a notice and permits delivery through the existing safety gates', async () => {
  vi.mocked(capacity.capacitySnapshot).mockResolvedValue(throttleSnapshot(4));
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  add(8);
  await withThrottle(queueState.config, 'example', async () => {
    expect(await run()).toMatchObject({ delivered: 1, remaining: 0 });
    expect(queueState.merged).toEqual([8]);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('proceeding'));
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
