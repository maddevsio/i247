import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { sense } from '../../src/sensors/sense.js';
import * as processes from '../../src/sensors/sensor-process.js';
import { configuration } from '../fixtures/config-fixture.js';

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
    source.mockClear().mockImplementation(() => { throw error; });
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
