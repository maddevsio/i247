import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { relocateState } from '../../src/state/state-relocation.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { acquireLock } from '../../src/platform/node-lock.js';

function stopped() {
  const s = stoppedInstallation();
  return { ...s, target: join(s.temp.path, 'moved') };
}

it('moves a stopped installation explicitly, preserving identity, STOP and records and repeating without an empty store', () => {
  const s = stopped();
  const before = s.store.read()!;
  expect(relocateState(s.file, s.target, false)).toMatchObject({ applied: false, from: s.store.directory, to: s.target });
  expect(readTrackedConfig(s.file).state.directory).toBe(s.store.directory);
  expect(() => relocateState(s.file, s.target, true, 'yes')).toThrow('move:consumer');
  relocateState(s.file, s.target, true, 'move:consumer');
  const selected = readTrackedConfig(s.file), moved = coreStore(selected);
  expect(moved.read()).toMatchObject({ installation: { id: before.installation.id, directory: s.target }, stop: { active: true } });
  expect(() => s.store.read()).toThrow('recovery data exists');
  expect(() => s.store.initialize()).toThrow('recovery data exists');
  expect(relocateState(s.file, s.target, true, 'move:consumer')).toMatchObject({ alreadySelected: true });
  expect(readFileSync(join(`${s.store.directory}.snapshot`, 'state.json'), 'utf8')).toContain('OWNER STOP');
});

it('refuses ambiguous paths, live or missing guard evidence, overlaps and unknown target data', () => {
  const s = stopped();
  expect(() => relocateState(s.file, join(s.store.directory, 'nested'), false)).toThrow('outside');
  const release = acquireLock(`${s.file}.lock`)!;
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('writer active'); release();
  s.store.update((state, save) => { state!.guards = {}; save(state!); });
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('unverified');
  s.store.update((state, save) => { state!.guards.writer = { pid: 112233, source: 'observed', observedAt: new Date().toISOString() }; save(state!); });
  mkdirSync(s.target, { mode: 0o700 }); writeFileSync(join(s.target, 'unknown'), 'preserve');
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('unknown data');
  expect(readFileSync(join(s.target, 'unknown'), 'utf8')).toBe('preserve');
  expect(readTrackedConfig(s.file).state.directory).toBe(s.store.directory);
});

it('moves schema-owned subdirectories through the same stopped migration without another store', () => {
  const s = stopped();
  const area = { name: 'owned', validate: (value: unknown) => value !== null && typeof value === 'object', disposable: () => false };
  mkdirSync(join(s.store.directory, 'owned'), { mode: 0o700 });
  writeFileSync(join(s.store.directory, 'owned', 'record.json'), '{"value":"retain"}', { mode: 0o600 });
  relocateState(s.file, s.target, true, 'move:consumer', [area]);
  expect(readFileSync(join(s.target, 'owned', 'record.json'), 'utf8')).toBe('{"value":"retain"}');
  expect(readFileSync(join(`${s.store.directory}.snapshot`, 'owned', 'record.json'), 'utf8')).toBe('{"value":"retain"}');
});
