import { writeFileSync } from 'node:fs';
import { configuration } from './config-fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { scheduleDeclarationSchema, schedulingSchema } from '../../src/config/schedule-config.js';
import { initializedInstallation } from './configuration/state-installation.js';
import type { CoreState } from '../../src/config/state/state-schema.js';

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
    quota: { backend: 'i247', owner: config.topology.coordinator, timing: { kind: 'interval', intervalSeconds: 10 },
      audience: ['supervisor', 'coordinator'], contents: { kind: 'sensors', sensors: ['load'], condition } },
  } });
  const set = (value: number) => writeFileSync(directory.path + '/load.json', JSON.stringify({ value }));
  set(2);
  return { config, directory, set };
}
