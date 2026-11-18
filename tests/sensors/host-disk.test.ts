import fs from 'node:fs';
import os from 'node:os';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hostDisk, hostDiskBrief } from '../../src/sensors/host-disk.js';
import { hostLoadHumanBrief, hostLoadSensor } from '../../src/sensors/host-load.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';

const observedAt = '2026-11-16T20:00:00.000Z';
const counters = (bavail = 20, blocks = 100, bsize = 4096): fs.StatsFs => ({ bavail, blocks, bsize, bfree: 30, type: 1, files: 100, ffree: 50 });
beforeEach(() => vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(observedAt));
afterEach(vi.restoreAllMocks);

it.each(['linux', 'darwin', 'win32'] as const)('observes process-available bytes once on %s and shares threshold/output facts', async platform => {
  const config = configuration();
  config.root = '/selected/project';
  config.sensors = { 'host-load': sensorConfigSchema.parse({ thresholds: [{ path: 'disk.availableBytes', above: 80000 }, { path: 'disk.availablePercent', above: 20 }] }) };
  vi.spyOn(os, 'platform').mockReturnValue(platform);
  vi.spyOn(os, 'cpus').mockReturnValue([]);
  vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0]);
  const stat = vi.spyOn(fs, 'statfsSync').mockReturnValue(counters());
  const report = await sense(config, 'example', 'host-load');
  const data = report.sensors[0].data as ReturnType<typeof hostLoadSensor.read>;
  expect(data.disk).toEqual({ path: '/selected/project', observedAt, availableBytes: 81920, totalBytes: 409600, availablePercent: 20 });
  expect(report.sensors[0].thresholds).toEqual([{ path: 'disk.availableBytes', above: 80000, value: 81920 }]);
  const line = 'disk /selected/project: available 81920 B / total 409600 B (20.0% available) @ ' + observedAt;
  expect(renderSense(report)).toContain(line);
  expect(hostLoadHumanBrief(data)).toContain('Disk: free 0 of 0 GB (20%)');
  expect(hostLoadHumanBrief(data)).not.toContain('/selected/project');
  expect(stat).toHaveBeenCalledExactlyOnceWith('/selected/project');
  stat.mockImplementation(() => { throw new Error('unsupported'); });
  expect((await sense(config, 'example', 'host-load')).sensors[0].actNow).toBe(false);
});

it.each([counters(0), counters(100)])('preserves measured zero/full availability', stat => {
  vi.spyOn(fs, 'statfsSync').mockReturnValue(stat);
  expect(hostDisk('/target').availablePercent).toBe(stat.bavail);
});

it.each([counters(-1), counters(101), counters(20, 0), counters(20, 100, 0), counters(NaN), counters(20, 100, Number.MAX_SAFE_INTEGER)])('keeps invalid or unrepresentable stats unknown', stat => {
  vi.spyOn(fs, 'statfsSync').mockReturnValue(stat);
  expect(hostDisk('/target')).toEqual({ path: '/target', observedAt, availableBytes: null, totalBytes: null, availablePercent: null });
});

it('keeps unsupported/stat errors unknown and renders explicit units/path/time', () => {
  vi.spyOn(fs, 'statfsSync').mockImplementation(() => { throw new Error('unsupported'); });
  expect(hostDiskBrief(hostDisk('/missing'))).toBe('disk /missing: available unknown B / total unknown B (unknown% available) @ ' + observedAt);
});

it('does not stat a disk during standalone local host-load admission', () => {
  vi.spyOn(os, 'cpus').mockReturnValue([]);
  vi.spyOn(os, 'loadavg').mockReturnValue([1, 2, 3]);
  const stat = vi.spyOn(fs, 'statfsSync');
  expect(hostLoadSensor.read().disk).toBeUndefined();
  expect(stat).not.toHaveBeenCalled();
});
