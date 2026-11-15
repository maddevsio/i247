import { writeFileSync } from 'node:fs';
import { configuration } from './config-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { sensorConfigSchema } from '../../src/sensors/sensor-config.js';
import { schedulingSchema } from '../../src/schedules/schedule-config.js';

export function scheduleFixture(condition = 'threshold') {
  const directory = temporaryDirectory('schedule-');
  const config = configuration();
  config.projects.example.root = directory.path;
  config.projects.example.sensors = { load: sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(require("fs").readFileSync("load.json","utf8"))'], thresholds: [{ path: 'value', above: 3 }] }) };
  config.projects.example.scheduling = schedulingSchema.parse({ command: ['t3'], threads: { supervisor: 'thread-s', coordinator: 'thread-c' }, schedules: {
    quota: { intervalSeconds: 10, sensors: ['load'], audience: ['supervisor', 'coordinator', 'coordinator'], condition },
  } });
  const set = (value: number) => writeFileSync(directory.path + '/load.json', JSON.stringify({ value }));
  set(2);
  return { config, directory, set };
}
