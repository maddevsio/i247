import os from 'node:os';
import { sensorAlerts, withSensorAlerts } from '../../src/sensors/sensor-alerts.js';
import { afterEach, expect, it, vi } from 'vitest';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/sensors/sensor-config.js';
import { configReference } from '../../src/config/config-reference.js';

afterEach(() => vi.restoreAllMocks());
it.each(['linux', 'win32'] as const)('preserves zero load on Linux and unknown on Windows (%s)', async platform => {
  const config = configuration();
  config.projects.example.sensors = { 'host-load': sensorConfigSchema.parse({ thresholds: [{ path: 'load5', above: 10 }] }) };
  const read = vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0]);
  vi.spyOn(os, 'platform').mockReturnValue(platform);
  vi.spyOn(os, 'cpus').mockReturnValue(Array(8).fill({}));
  const report = await sense(config, 'example', 'host-load');
  expect(read).toHaveBeenCalledOnce();
  expect(renderSense(report)).toBe(`host load ${platform === 'linux' ? '0.0' : 'unknown'} / 8 CPU\n`);
  expect(report.sensors[0].actNow).toBe(false);
});
it('validates and documents action verb lists in the config reference', () => {
  expect(sensorConfigSchema.safeParse({ at: [42] }).success).toBe(false);
  expect(sensorConfigSchema.safeParse({ at: ['bad verb'] }).success).toBe(false);
  expect(configReference().find(row => row.key === 'projects.*.sensors.*.at')?.description).toContain('NOTICE');
});

it('avoids a second reading through legacy board and briefing alerts for action sensors', async () => {
  const config = configuration();
  config.projects.example.sensors = { 'host-load': sensorConfigSchema.parse({ at: ['board'], thresholds: [{ path: 'load5', above: 10 }] }) };
  const read = vi.spyOn(os, 'loadavg');
  expect(await sensorAlerts(config, 'example')).toEqual([]);
  const consume = vi.fn();
  withSensorAlerts(config, 'example', undefined, consume);
  expect(consume).toHaveBeenCalledWith([]);
  expect(read).not.toHaveBeenCalled();
});
