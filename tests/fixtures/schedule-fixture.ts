import { writeFileSync } from 'node:fs';
import { onTestFinished, vi } from 'vitest';
import { configuration } from './config-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { scheduleDeclarationSchema, schedulingSchema } from '../../src/config/schedule-config.js';
import { initializedInstallation } from './configuration/state-installation.js';
import type { CoreState } from '../../src/config/state/state-schema.js';
import { sense } from '../../src/sensors/sense.js';
import * as worker from '../../src/sensors/sensor-process.js';

/** Let controlled source mocks run through the same inline selection used by the worker. */
export function mockSharedSensorWorker() {
  const process = vi.spyOn(worker, 'sensorProcess').mockImplementation(async (config, project, id, rawShared, workerBoard) => {
    const result = await sense(config, project, id, undefined, rawShared ? { shared: true, inline: true, workerBoard } : undefined);
    const reading = result.sensors[0];
    if ('reason' in reading) throw new worker.SensorAcquisitionFailure({ status: reading.status, reason: reading.reason });
    return reading.data;
  });
  onTestFinished(() => process.mockRestore());
}

/** Shared initialized scheduler boundary; pending obligations remain real core records. */
export function scheduleInstallation(pending: CoreState['pending'] = []) {
  const s = initializedInstallation();
  s.store.update((state, save) => { state!.recovery.hold = false; state!.pending = pending; save(state!); });
  return s;
}

export function schedulePair(owner: string, audience: string[], condition: 'changed' | 'threshold') {
  const common = { owner, audience, timing: { kind: 'interval', intervalSeconds: 60 } };
  return {
    wakeup: scheduleDeclarationSchema.parse({ ...common, backend: 't3', contents: { kind: 'context', reference: 'entry' } }),
    digest: scheduleDeclarationSchema.parse({ ...common, backend: 'i247', contents: { kind: 'sensors', sensors: ['capacity'], condition } }),
  };
}

export function scheduleFixture(condition = 'threshold') {
  const directory = temporaryDirectory('schedule-');
  const config = configuration();
  config.root = directory.path;
  config.sensors = { load: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(require("fs").readFileSync("load.json","utf8"))'], thresholds: [{ path: 'value', above: 3 }] }) };
  config.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { supervisor: 'thread-s', coordinator: 'thread-c' }, schedules: {
    quota: { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 10 },
      audience: ['supervisor', 'coordinator'], contents: { kind: 'sensors', sensors: ['load'], condition } },
  } });
  const set = (value: number) => writeFileSync(directory.path + '/load.json', JSON.stringify({ value }));
  set(2);
  return { config, directory, set };
}

export function testSchedule(condition?: string) {
  const fixture = scheduleFixture(condition);
  onTestFinished(fixture.directory.remove);
  return fixture;
}
