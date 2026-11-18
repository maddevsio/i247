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
