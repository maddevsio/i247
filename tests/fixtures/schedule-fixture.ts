import { writeFileSync } from 'node:fs';
import { configuration } from './config-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';

export function scheduleFixture(condition = 'threshold') {
  const directory = temporaryDirectory('schedule-');
  const config = configuration();
  config.root = directory.path;
  config.sensors = { load: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(require("fs").readFileSync("load.json","utf8"))'], thresholds: [{ path: 'value', above: 3 }] }) };
  config.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { supervisor: 'thread-s', coordinator: 'thread-c' }, schedules: {
    quota: { backend: 'i247', owner: config.topology.coordinator, timing: { kind: 'interval', intervalSeconds: 10 },
      audience: ['supervisor', 'coordinator'], contents: { kind: 'sensors', sensors: ['load'], condition } },
  } });
  const set = (value: number) => writeFileSync(directory.path + '/load.json', JSON.stringify({ value }));
  set(2);
  return { config, directory, set };
}
