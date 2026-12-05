import { isReadOnlyCapacity } from '../../src/capacity/capacity-observation-mode.js';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { execFile, execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { sense } from '../../src/sensors/sense.js';
import * as processes from '../../src/sensors/sensor-process.js';
import { configuration } from '../fixtures/config-fixture.js';
import { workerSubject } from '../fixtures/notifications/worker-fixture.js';
import { throttleSnapshot } from '../fixtures/throttle-fixture.js';

vi.mock('node:child_process', { spy: true });

it('uses the observation budget for direct command sources', async () => {
  const config = configuration();
  const command = ['controlled-reading'];
  const source = vi.mocked(execFileSync).mockReturnValue('{"value":2}');
  for (const [timeoutMs, expected] of [[undefined, 10000], [700, 700]]) {
    config.sensors = { reading: sensorConfigSchema.parse({ command, timeoutMs }) };
    const report = await sense(config, config.id, 'reading');
    expect(report.sensors[0]).toMatchObject({ status: 'observed', data: { value: 2 } });
    expect(source).toHaveBeenLastCalledWith(command[0], [], expect.objectContaining({ timeout: expected }));
  }
});

it('preserves the same source timeout and unavailable facts for explicit and shared selection', async () => {
  const config = configuration();
  config.sensors = { reading: sensorConfigSchema.parse({ command: ['controlled-reading'], timeoutMs: 250 }) };
  const source = vi.mocked(execFileSync);
  for (const [error, status, reason] of [
    [Object.assign(new Error('private process output'), { code: 'ETIMEDOUT' }), 'pending/slow', 'Observation exceeded its 250 ms deadline'],
    [Object.assign(new Error('private process output'), { status: 2 }), 'unavailable', 'Sensor source execution failed'],
    [Object.assign(new Error('private process output'), { code: 'ENOBUFS' }), 'unavailable', 'Sensor source exceeded its output limit'],
  ]) {
    source.mockClear().mockImplementation(() => throwExternalFailure(error));
    const explicit = await sense(config, config.id, 'reading');
    const shared = await sense(config, config.id, 'reading', undefined, { shared: true });
    expect(source).toHaveBeenCalledTimes(2);
    expect(shared.sensors).toEqual(explicit.sensors);
    expect(shared.sensors[0]).toMatchObject({ status, reason, data: null, actNow: null, thresholds: [] });
  }
});

it('surfaces a bounded subprocess output limit without a retry', async () => {
  const config = configuration();
  config.sensors = { reading: sensorConfigSchema.parse({ command: ['controlled-reading'] }) };
  const read = vi.spyOn(processes, 'sensorProcess').mockRejectedValue(Object.assign(new RangeError('private process output'),
    { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }));
  try {
    const report = await sense(config, config.id, 'reading', undefined, { bounded: true });
    expect(report.sensors[0]).toMatchObject({ status: 'unavailable', reason: 'Sensor source exceeded its output limit', data: null, actNow: null });
    expect(read).toHaveBeenCalledOnce();
  } finally { read.mockRestore(); }
});

it('preserves validation refusals and unexpected errors for selected reads', async () => {
  const config = configuration();
  config.sensors = { reading: sensorConfigSchema.parse({ command: ['controlled-reading'] }) };
  const source = vi.mocked(execFileSync);
  for (const error of [new VerbRefusal('controlled refusal'), new TypeError('controlled programming error')]) {
    source.mockClear().mockImplementation(() => { throw error; });
    await expect(sense(config, config.id, 'reading')).rejects.toBe(error);
    await expect(sense(config, config.id, 'reading', undefined, { shared: true })).rejects.toBe(error);
    expect(source).toHaveBeenCalledTimes(2);
  }
});

it('bounds one shared built-in process while the inline reader preserves raw shared facts', async () => {
  const config = configuration();
  config.sensors = {
    board: sensorConfigSchema.parse({ timeoutMs: 75 }),
    capacity: sensorConfigSchema.parse({}),
    'thread-observation': sensorConfigSchema.parse({}),
  };
  const input = vi.fn<(payload: string) => void>();
  const child = vi.mocked(execFile).mockImplementationOnce((...args: unknown[]) => {
    expect(args[2]).toMatchObject({ timeout: 75 });
    const reply = args[3] as (error: Error, out: string, diagnostics: string) => void;
    reply(Object.assign(new Error('hidden source output'), { killed: true }), '', '');
    return { stdin: { end: input } } as never;
  });
  const board = vi.spyOn(builtinSensors.board, 'read');
  const rawThreads = { status: 'partial', subjects: [workerSubject('implementer', 'worker-thread')] };
  const rawCapacity = throttleSnapshot(0);
  const threads = vi.spyOn(builtinSensors['thread-observation'], 'read').mockReturnValue(rawThreads as never);
  const capacity = vi.spyOn(builtinSensors.capacity, 'read').mockResolvedValue(rawCapacity);
  try {
    const slow = await sense(config, config.id, 'board', undefined, { shared: true });
    expect(slow.sensors[0]).toMatchObject({ data: null, actNow: null, status: 'pending/slow',
      reason: 'Observation exceeded its 75 ms deadline' });
    expect(JSON.parse(input.mock.calls[0][0])).toMatchObject({ sensor: 'board', rawShared: true });
    expect(board).not.toHaveBeenCalled();

    const inline = { shared: true, inline: true } as const;
    const workerReport = await sense(config, config.id, 'thread-observation', undefined, inline);
    expect(workerReport.sensors[0].data).toEqual(rawThreads);
    const capacityReport = await sense(config, config.id, 'capacity', undefined, inline);
    expect(capacityReport.sensors[0].data).toEqual(rawCapacity);
    expect(capacity).toHaveBeenCalledOnce();
    expect(threads).toHaveBeenCalledOnce();
    expect(child).toHaveBeenCalledOnce();
  } finally { child.mockRestore(); board.mockRestore(); threads.mockRestore(); capacity.mockRestore(); }
});

it('runs the existing capacity reader inside its read-only context for preview workers', async () => {
  const config = configuration();
  const mode: boolean[] = [];
  const reader = vi.spyOn(builtinSensors.capacity, 'read').mockImplementation(async () => {
    await Promise.resolve();
    mode.push(isReadOnlyCapacity());
    return throttleSnapshot(0);
  });
  try {
    await sense(config, config.id, 'capacity', undefined, { inline: true, readOnly: true });
    await sense(config, config.id, 'capacity', undefined, { inline: true });
    expect(mode).toEqual([true, false]);
    config.capacitySource = { command: ['external-capacity'], cwd: config.root, cacheFile: 'cache.json' };
    await expect(sense(config, config.id, 'capacity', undefined, { inline: true, readOnly: true }))
      .rejects.toThrow('Sensor capacity has no trusted read-only preview path');
    delete config.capacitySource;
    config.sensors = { capacity: sensorConfigSchema.parse({ command: ['external-capacity'] }) };
    await expect(sense(config, config.id, 'capacity', undefined, { inline: true, readOnly: true }))
      .rejects.toThrow('Sensor capacity has no trusted read-only preview path');
    expect(reader).toHaveBeenCalledTimes(2);
  } finally { reader.mockRestore(); }
});
