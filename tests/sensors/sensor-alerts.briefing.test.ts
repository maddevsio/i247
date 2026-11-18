import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { cliInput } from '../../src/cli/cli-input.js';
import { showBriefing } from '../../src/cli/cli-read.js';
import * as configFile from '../../src/config/config-file.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as observation from '../../src/sensors/sensor-process.js';
import { configuration } from '../fixtures/config-fixture.js';

it('bounds an explicitly selected briefing sensor and names the next available read', async () => {
  const config = configuration();
  const path = resolve('configured file.yaml');
  const load = vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const read = vi.spyOn(observation, 'sensorProcess');
  const write = vi.fn();
  const briefing = () => showBriefing(cliInput(['briefing', '--config', path, '--project', 'example',
    '--role', 'implementer', '--section', 'sensorAlerts'], write));
  const alerts = () => JSON.parse(write.mock.lastCall![0]);
  const sensor = sensorConfigSchema.parse({ command: ['controlled-reading'], timeoutMs: 9000,
    thresholds: [{ path: 'load', above: 1 }], briefing: { timeoutMs: 100 } });
  config.sensors = { reading: sensor };
  try {
    read.mockRejectedValue(Object.assign(new Error('internal diagnostics'), { killed: true }));
    await briefing();
    expect(read.mock.calls[0][0].sensors?.reading.timeoutMs).toBe(100);
    expect(sensor.timeoutMs).toBe(9000);
    expect(alerts()).toEqual([{ id: 'reading', status: 'pending/slow', reason: 'Observation exceeded its 100 ms deadline',
      next: `Run i247 sense --config '${path}' --project 'example' --role 'implementer' --sensor 'reading'` }]);

    config.scheduling = schedulingSchema.parse({ command: ['unused'], threads: { implementer: 'observed-thread' }, schedules: {
      digest: { backend: 'i247', owner: 'coordinator', audience: ['implementer'], timing: { kind: 'interval', intervalSeconds: 60 },
        contents: { kind: 'sensors', condition: 'changed', sensors: ['reading'] } },
    } });
    await briefing();
    expect(alerts()[0].next).toBe('Configured destination for digest is implementer (observed-thread).');

    read.mockResolvedValue({ load: 2 });
    await briefing();
    expect(alerts()).toEqual([{ id: 'reading', thresholds: [{ path: 'load', above: 1, value: 2 }], data: { load: 2 } }]);
    read.mockResolvedValue({ load: 1 });
    await briefing();
    expect(alerts()).toEqual([]);
  } finally { load.mockRestore(); read.mockRestore(); }
});
