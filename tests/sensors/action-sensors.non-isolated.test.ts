import { fixtureCpus } from './cpu-fixture.js';
import fs from 'node:fs';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { runContext } from '../../src/cli/cli-dispatch.js';
import { selectedCliInput as cliInput } from '../fixtures/input/selected-cli.js';
import { withActionSensors } from '../../src/sensors/action-sensors.js';
import * as trackedConfig from '../../src/config/tracked-config.js';
import * as configFile from '../../src/config/config-file.js';
import * as verbs from '../../src/cli/verb-cli.js';
import os from 'node:os';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { configuration } from '../fixtures/config-fixture.js';
import * as admission from '../../src/cli/cli-admission.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';

afterEach(vi.restoreAllMocks);

it('keeps detailed opted-in task-assign facts and scheduled host threshold observations', async () => {
  mockSharedSensorWorker();
  const { config, directory } = scheduleFixture();
  vi.spyOn(fs, 'statfsSync').mockReturnValue({ bsize: 4096, blocks: 100, bavail: 20, bfree: 30, files: 1, ffree: 1, type: 1 });
  vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-11-16T20:00:00.000Z');
  config.sensors = { 'host-load': sensorConfigSchema.parse({ at: ['task-assign'], thresholds: [{ path: 'load5', above: 10 }] }) };
  const quota = config.scheduling!.schedules.quota;
  assert(quota.backend === 'i247');
  quota.contents.sensors = ['host-load'];
  config.scheduling!.schedules.quota.audience = ['coordinator'];
  vi.spyOn(trackedConfig, 'readTrackedConfig').mockReturnValue(config);
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  vi.spyOn(admission, 'admitCliWriter').mockImplementation(() => {});
  const action = vi.spyOn(verbs, 'runVerbCommand').mockImplementation(() => {});
  const load = vi.spyOn(os, 'loadavg').mockReturnValue([20, 15.1, 12]);
  vi.spyOn(os, 'cpus').mockReturnValue(fixtureCpus(8));
  vi.spyOn(os, 'platform').mockReturnValue('linux');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const context = cliInput(['task-assign', '--config', 'fixture'], vi.fn());
  try {
    await runContext(context);
    expect(action).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('NOTICE · host load 15.1 (5m) / 8 CPU; CPU: unknown (load5 above 10); disk '));
    const digest = await runSchedules(config, 'example', true, { now: () => 0 });
    expect(digest.messages[0].message.split('\n').slice(1).join('\n')).toContain('host load 15.1 (5m) / 8 CPU; CPU: unknown (load5 above 10)');
    expect(digest.messages[0].message).not.toContain('inspect status');
    delete config.sensors!['host-load'].at;
    stderr.mockClear();
    await runContext(context);
    expect(stderr).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(2);
  } finally { directory.remove(); }
});

it('keeps action sensors advisory, honors enablement and audience, and supports command plugins', async () => {
  const config = configuration();
  const read = vi.spyOn(trackedConfig, 'readTrackedConfig').mockReturnValue(config);
  vi.spyOn(configFile, 'loadConfig').mockReturnValue(config);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const context = cliInput(['board', '--config', 'fixture', '--role', 'coordinator'], vi.fn());
  const action = vi.fn(() => 'done');
  expect(() => withActionSensors(context, () => { throw new Error('action failure'); })).toThrow('action failure');
  expect(withActionSensors(cliInput(['board'], vi.fn()), action)).toBe('done');
  read.mockImplementationOnce(() => { throw new Error('bad config'); });
  expect(withActionSensors(context, action)).toBe('done');
  config.sensors = {
    off: sensorConfigSchema.parse({ enabled: false, at: ['board'] }),
    filtered: sensorConfigSchema.parse({ at: ['board'], audience: ['owner'] }),
    broken: sensorConfigSchema.parse({ at: ['board'], command: [process.execPath, '-e', 'process.exit(1)'] }),
    malformed: sensorConfigSchema.parse({ at: ['board'], command: [process.execPath, '-e', 'console.log("invalid JSON")'] }),
    plugin: sensorConfigSchema.parse({ at: ['board'], command: [process.execPath, '-e', 'console.log("{\\"value\\":4}")'] }),
  };
  expect(await withActionSensors(context, action)).toBe('done');
  expect(stderr.mock.calls.map(row => row[0])).toEqual([
    'NOTICE · broken: unavailable (Sensor source execution failed) · act-now=unknown\n',
    'NOTICE · malformed: unavailable\n',
    'NOTICE · plugin: value=4 · act-now=no\n',
  ]);
  config.sensors = { off: sensorConfigSchema.parse({ enabled: false, at: ['board'] }) };
  expect(withActionSensors(context, action)).toBe('done');
  config.sensors.off.enabled = true;
  vi.spyOn(configFile, 'loadConfig').mockImplementationOnce(() => { throw new Error('effective unavailable'); });
  expect(withActionSensors(context, action)).toBe('done');
  context.values.project = 'missing';
  expect(withActionSensors(context, action)).toBe('done');
});
