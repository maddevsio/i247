import { afterEach, expect, it, vi } from 'vitest';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { mockSharedSensorWorker } from '../fixtures/schedule-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { configuration } from '../fixtures/config-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

afterEach(() => vi.restoreAllMocks());

it('finishes asynchronous capacity observation before synchronous board reads', async () => {
  mockSharedSensorWorker();
  const config = configuration();
  const directory = temporaryDirectory('schedule-observe-order-');
  config.root = directory.path;
  config.sensors = { capacity: sensorConfigSchema.parse({}), board: sensorConfigSchema.parse({}),
    'thread-observation': sensorConfigSchema.parse({ audience: ['owner'] }) };
  config.scheduling = schedulingSchema.parse({
    command: ['t3'], threads: { owner: 'owner-thread' },
    schedules: { 'owner-digest': { backend: 'i247', owner: 'coordinator',
      timing: { kind: 'interval', intervalSeconds: 10 }, audience: ['owner'],
      contents: { kind: 'sensors', sensors: ['capacity', 'board', 'thread-observation'], condition: 'changed' } } },
  });
  let capacitySettled = false;
  vi.spyOn(builtinSensors.capacity, 'read').mockImplementation(() => Promise.resolve().then(() => {
    capacitySettled = true;
    return { source: 'builtin', status: 'unknown', reason: 'unconnected', observed_at: null, freshness: 'unknown', cached: false, products: [] };
  }));
  const boardSawCapacity = vi.fn(() => capacitySettled);
  vi.spyOn(builtinSensors.board, 'read').mockImplementation(() => {
    boardSawCapacity();
    return { tasks: 1, actionable: 0, openPrs: 0, stages: { implementation: 1 }, ready: 0, waiting: 0, backlog: 0 };
  });
  const send = vi.fn();
  const threadRead = vi.spyOn(builtinSensors['thread-observation'], 'read');
  try {
    const result = await runSchedules(config, 'example', false, { driver: { send }, now: () => 0 });
    expect(boardSawCapacity).toHaveReturnedWith(true);
    expect(result.messages).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(threadRead).not.toHaveBeenCalled();
    expect(result.messages[0].message).toContain('Capacity');
    expect(result.messages[0].message).toContain('board:');
  } finally { directory.remove(); }
});
