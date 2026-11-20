import { fixtureCpus } from './cpu-fixture.js';
import fs from 'node:fs';
import os from 'node:os';
import { sensorAlerts, withSensorAlerts } from '../../src/sensors/sensor-alerts.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { hostLoadBrief, hostLoadHumanBrief } from '../../src/sensors/host-load.js';
import * as cpu from '../../src/sensors/host-cpu.js';
import { configReference } from '../../src/config/config-reference.js';

beforeEach(() => vi.spyOn(fs, 'statfsSync').mockReturnValue({ bsize: 4096, blocks: 100, bavail: 20, bfree: 30, files: 1, ffree: 1, type: 1 }));
afterEach(() => vi.restoreAllMocks());
it.each(['linux', 'darwin', 'win32'] as const)('preserves zero load on Linux and unknown on Windows (%s)', async platform => {
  const config = configuration();
  config.sensors = { 'host-load': sensorConfigSchema.parse({ thresholds: [{ path: 'load5', above: 10 }] }) };
  const read = vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0]);
  vi.spyOn(os, 'platform').mockReturnValue(platform);
  vi.spyOn(os, 'cpus').mockReturnValue(fixtureCpus(8));
  const report = await sense(config, 'example', 'host-load');
  expect(read).toHaveBeenCalledOnce();
  expect(renderSense(report).split('; disk ')[0] + '\n').toBe(`host load ${platform !== 'win32' ? '0.0' : 'unknown'} (5m) / 8 CPU; CPU: unknown\n`);
  expect(report.sensors[0].actNow).toBe(false);
});
it('validates and documents action verb lists in the config reference', () => {
  expect(sensorConfigSchema.safeParse({ at: [42] }).success).toBe(false);
  expect(sensorConfigSchema.safeParse({ at: ['bad verb'] }).success).toBe(false);
  expect(configReference().find(row => row.key === 'sensors.*.at')?.description).toContain('NOTICE');
});

it('renders a diskless detailed host observation without inventing filesystem facts', () => {
  expect(hostLoadBrief({ load5: 2, cpus: 4 }, [])).toBe('host load 2.0 (5m) / 4 CPU; CPU: unknown');
});

it('avoids a second reading through legacy board and briefing alerts for action sensors', async () => {
  const config = configuration();
  config.sensors = { 'host-load': sensorConfigSchema.parse({ at: ['board'], thresholds: [{ path: 'load5', above: 10 }] }) };
  const read = vi.spyOn(os, 'loadavg');
  expect(await sensorAlerts(config, 'example')).toEqual([]);
  const consume = vi.fn();
  await withSensorAlerts(config, 'example', undefined, consume);
  expect(consume).toHaveBeenCalledWith([]);
  expect(read).not.toHaveBeenCalled();
});

it('uses one structured CPU observation for thresholds and both audiences', async () => {
  const config = configuration();
  config.sensors = { 'host-load': sensorConfigSchema.parse({ thresholds: [{ path: 'cpuPercent', above: 50 }, { path: 'load5', above: 15 }] }) };
  vi.spyOn(os, 'loadavg').mockReturnValue([99, 10, 99]);
  vi.spyOn(os, 'cpus').mockReturnValue(fixtureCpus(4));
  vi.spyOn(os, 'platform').mockReturnValue('darwin');
  const read = vi.spyOn(cpu, 'hostCpu').mockReturnValue({ cpuPercent: 75, cpuIntervalMs: 3000 });
  const report = await sense(config, 'example', 'host-load');
  expect(report.sensors[0].thresholds).toEqual([{ path: 'cpuPercent', above: 50, value: 75 }]);
  expect(renderSense(report).split('; disk ')[0] + '\n').toBe('host load 10.0 (5m) / 4 CPU; CPU: 75.0% / 3000 ms (cpuPercent above 50)\n');
  const data = report.sensors[0].data as Parameters<typeof hostLoadBrief>[0];
  expect(hostLoadHumanBrief(data)).toContain('CPU: 75% · Load over 5m: 10.0 on 4 CPU');
  expect(hostLoadHumanBrief({ ...data, cpuPercent: null, cpuIntervalMs: null }, 'ru')).toContain('CPU: неизвестно');
  expect(read).toHaveBeenCalledOnce();
  read.mockReturnValue({ cpuPercent: null, cpuIntervalMs: null });
  expect((await sense(config, 'example', 'host-load')).sensors[0].actNow).toBe(false);
});

it('renders compact decimal GB and preserves unknown or zero host measurements', () => {
  const data = { load5: 4.7, cpus: 8, cpuPercent: 93, cpuIntervalMs: 21000,
    disk: { path: '/controlled', observedAt: '2030-01-01T00:00:00Z', availableBytes: 811e9, totalBytes: 983e9, availablePercent: 82.5 } };
  expect(hostLoadHumanBrief(data, 'ru-RU')).toBe('CPU: 93% · Нагрузка за 5 мин: 4,7 на 8 CPU\nДиск: свободно 811 из 983 ГБ (83%)');
  expect(hostLoadHumanBrief(data, 'en-US')).toBe('CPU: 93% · Load over 5m: 4.7 on 8 CPU\nDisk: free 811 of 983 GB (83%)');
  for (const language of ['de-DE', 'RU-RU']) {
    expect(hostLoadHumanBrief(data, language)).toBe('CPU: 93% · Load over 5m: 4,7 on 8 CPU\nDisk: free 811 of 983 GB (83%)');
  }
  const unknown = { ...data, load5: null, cpuPercent: null, disk: { ...data.disk, availableBytes: null, totalBytes: null, availablePercent: null } };
  expect(hostLoadHumanBrief(unknown, 'ru')).toContain('Диск: свободно неизвестно из неизвестно ГБ (неизвестно)');
  expect(hostLoadHumanBrief(unknown, 'en')).toContain('CPU: unknown');
  expect(hostLoadHumanBrief({ load5: 0, cpus: 8, cpuPercent: 0 }, 'en')).toBe('CPU: 0% · Load over 5m: 0.0 on 8 CPU\nDisk: free unknown');
});
