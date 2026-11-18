import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { sense } from '../../src/sensors/sense.js';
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
  ]) {
    source.mockClear().mockImplementation(() => { throw error; });
    const explicit = await sense(config, config.id, 'reading');
    const shared = await sense(config, config.id, 'reading', undefined, { shared: true });
    expect(source).toHaveBeenCalledTimes(2);
    expect(shared.sensors).toEqual(explicit.sensors);
    expect(shared.sensors[0]).toMatchObject({ status, reason, data: null, actNow: null, thresholds: [] });
  }
});
