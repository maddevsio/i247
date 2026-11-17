import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { applicationStore } from '../../src/config/config-application-store.js';
import { reconcileApplication } from '../../src/config/config-application.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';
import { coreStore } from '../../src/config/state/core-store.js';

it('shares one serialized core record with STOP and bindings and refuses absent or corrupt evidence', () => {
  const s = applicationScenario();
  const store = applicationStore(s.config);
  expect(store.read()).toBeUndefined();
  const state = reconcileApplication(s.config);
  const core = coreStore(s.config);
  core.update((current, save) => { current!.stop = { active: true, source: 'OWNER' }; save(current!); });
  store.update((_, save) => { save(state); save(state); });
  expect(store.read()).toEqual(state);
  expect(core.read()?.stop?.active).toBe(true);
  expect(() => store.update(() => { throw new Error('controlled failure'); })).toThrow('controlled failure');
  writeFileSync(join(core.directory, 'state.json'), '{invalid');
  expect(() => store.read()).toThrow('Corrupt');
  const absent = { ...s.config, state: { ...s.config.state, directory: join(s.temp.path, 'absent') } };
  expect(() => applicationStore(absent).update(() => {})).toThrow('missing');
});
