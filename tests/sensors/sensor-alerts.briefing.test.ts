import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import { showBriefing } from '../../src/cli/cli-read.js';
import { loadConfig } from '../../src/config/config-file.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as observation from '../../src/sensors/sensor-process.js';
import { operationalScenario } from '../fixtures/operational-config-fixture.js';

it('bounds an explicitly selected briefing sensor and names the next available read', async () => {
  const { config, file: path, store } = operationalScenario();
  const read = vi.spyOn(observation, 'sensorProcess');
  const write = vi.fn<(text: string) => void>();
  const briefing = (section = 'sensorAlerts') => showBriefing(cliInput(['briefing', '--config', path,
    '--role', 'implementer', '--section', section], write));
  const alerts = (): unknown => JSON.parse(write.mock.lastCall![0]);
  const sensor = sensorConfigSchema.parse({ command: ['controlled-reading'], timeoutMs: 9000,
    thresholds: [{ path: 'load', above: 1 }], briefing: { timeoutMs: 100 } });
  try {
    config.sensors = { reading: { ...sensor, briefing: undefined } };
    writeFileSync(path, stringify(config));
    await briefing();
    expect(alerts()).toEqual([]);
    expect(read).not.toHaveBeenCalled();

    config.sensors.reading = sensor;
    writeFileSync(path, stringify(config));
    read.mockRejectedValue(Object.assign(new Error('internal diagnostics'), { killed: true }));
    await briefing();
    expect(read.mock.calls[0][0].sensors?.reading.timeoutMs).toBe(100);
    expect(sensor.timeoutMs).toBe(9000);
    expect(alerts()).toEqual([{ id: 'reading', status: 'pending/slow', reason: 'Observation exceeded its 100 ms deadline',
      next: `Run i247 sense --config '${path}' --role 'implementer' --sensor 'reading'` }]);

    config.scheduling = schedulingSchema.parse({ command: ['unused'], threads: { implementer: 'observed-thread' }, schedules: {
      digest: { backend: 'i247', owner: 'coordinator', audience: ['implementer'], timing: { kind: 'interval', intervalSeconds: 60 },
        contents: { kind: 'sensors', condition: 'changed', sensors: ['reading'] } },
    } });
    writeFileSync(path, stringify(config));
    writeFileSync(store, 'sensors.reading.briefing.timeoutMs: 75\n');
    await briefing();
    expect(read.mock.calls.at(-1)![0].sensors?.reading.timeoutMs).toBe(75);
    expect(loadConfig(path).sensors?.reading.timeoutMs).toBe(9000);
    expect(alerts()).toHaveProperty('0', expect.objectContaining({ reason: 'Observation exceeded its 75 ms deadline',
      next: 'Configured destination for digest is implementer (observed-thread).' }));
    await briefing('all');
    expect(write.mock.lastCall![0]).toContain('NOT OBSERVED · reading: Observation exceeded its 75 ms deadline. Configured destination for digest is implementer (observed-thread).');

    read.mockResolvedValue({ load: 2 });
    await briefing();
    expect(alerts()).toEqual([{ id: 'reading', thresholds: [{ path: 'load', above: 1, value: 2 }], data: { load: 2 } }]);
    read.mockResolvedValue({ load: 1 });
    await briefing();
    expect(alerts()).toEqual([]);

    sensor.audience = ['supervisor'];
    writeFileSync(path, stringify(config));
    read.mockClear();
    await briefing();
    expect(alerts()).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  } finally { read.mockRestore(); }
});
