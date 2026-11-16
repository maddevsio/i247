import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { applicationStore } from '../../src/config/config-application-store.js';
import { reconcileApplication } from '../../src/config/config-application.js';
import { applicationScenario } from '../fixtures/configuration/config-application.js';

vi.mock('node:fs', async importOriginal => ({ ...await importOriginal<typeof fs>(), writeFileSync: vi.fn((...args: Parameters<typeof fs.writeFileSync>) => fsOriginalWrite(...args)) }));
const { writeFileSync: fsOriginalWrite } = await vi.importActual<typeof fs>('node:fs');
afterEach(vi.restoreAllMocks);

it('stores one private current record per selected config and releases its lock on failure', () => {
  const s = applicationScenario();
  const store = applicationStore(s.config.projects.example.root, s.file, 'example');
  expect(store.read()).toBeUndefined();
  const state = reconcileApplication(s.config, 'example');
  store.update((_, save) => { save(state); save(state); });
  expect(store.read()).toEqual(state);
  expect(applicationStore(s.config.projects.example.root, s.file, 'other').read()).toBeUndefined();
  const dir = join(s.config.projects.example.root, '.state/config-application');
  const file = join(dir, fs.readdirSync(dir)[0]);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  fs.mkdirSync(file + '.lock');
  expect(() => store.update(() => {})).toThrow('overlap');
  fs.rmdirSync(file + '.lock');
  expect(() => store.update(() => { throw new Error('controlled failure'); })).toThrow('controlled failure');
  fs.writeFileSync(file, '{secret');
  expect(() => store.read()).toThrow('state unavailable');
  fs.rmSync(file);
  const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('disk'); });
  expect(() => store.update((_, save) => save(state))).toThrow('disk');
  write.mockRestore();
  expect(fs.readdirSync(dir)).toEqual([]);
});
