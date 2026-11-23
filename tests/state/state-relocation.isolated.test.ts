import { z } from 'zod';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { relocateState } from '../../src/state/state-relocation.js';
import { coreStore } from '../../src/config/state/core-store.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { acquireLock } from '../../src/platform/node-lock.js';

vi.mock('node:fs', { spy: true });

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

it('resumes a copied state after interrupted config cutover and verifies snapshot provenance', async () => {
  const s = stopped(), actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  let fail = true;
  vi.mocked(renameSync).mockImplementation((source, target) => {
    if (String(target) === s.file && fail) { fail = false; throw new Error('cutover interrupted'); }
    return actual.renameSync(source, target);
  });
  onTestFinished(() => { vi.mocked(renameSync).mockImplementation(actual.renameSync); });
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('cutover interrupted');
  const snapshot = join(`${s.store.directory}.snapshot`, 'state.json'), original = readFileSync(snapshot, 'utf8');
  expect(readTrackedConfig(s.file).state.directory).toBe(s.store.directory);
  const foreign = relocationSnapshot.parse(JSON.parse(original)); foreign.relocation.to = '/different'; writeFileSync(snapshot, JSON.stringify(foreign));
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('provenance mismatch');
  writeFileSync(snapshot, original);
  expect(relocateState(s.file, s.target, true, 'move:consumer').applied).toBe(true);
  expect(coreStore(readTrackedConfig(s.file)).read()?.stop).toEqual({ active: true, source: 'OWNER STOP' });
});

it('resumes an interrupted copy only for its recorded target and preserves conflicting originals', async () => {
  const s = stopped(), actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  vi.mocked(copyFileSync).mockImplementationOnce(() => { throw new Error('copy interrupted'); });
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('copy interrupted');
  expect(() => relocateState(s.file, s.target + '-other', true, 'move:consumer')).toThrow('Another relocation');
  const source = join(s.store.directory, 'state.json'), original = readFileSync(source, 'utf8');
  const wrongConfig = relocationSnapshot.parse(JSON.parse(original)); wrongConfig.relocation.config = '/different'; writeFileSync(source, JSON.stringify(wrongConfig));
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('Another relocation'); writeFileSync(source, original);
  mkdirSync(`${s.store.directory}.snapshot`, { mode: 0o700 });
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('snapshot already exists'); rmSync(`${s.store.directory}.snapshot`, { recursive: true });
  writeFileSync(join(s.store.directory, 'unknown'), 'preserve');
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('valid inventory'); rmSync(join(s.store.directory, 'unknown'));
  const target = join(s.target, 'state.json'); writeFileSync(target, original + ' ');
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('differing data');
  expect(readFileSync(source, 'utf8')).toBe(original); expect(readFileSync(target, 'utf8')).toBe(original + ' ');
  writeFileSync(target, original);
  expect(relocateState(s.file, s.target, true, 'move:consumer').applied).toBe(true);
  expect(actual.existsSync(`${s.store.directory}.snapshot`)).toBe(true);
});

it('refuses a disappearing source instead of adopting an existing destination', async () => {
  const s = stopped(), actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  const source = join(s.store.directory, 'state.json');
  const existing = snapshotFields.parse(JSON.parse(actual.readFileSync(source, 'utf8')));
  existing.relocation = { from: s.store.directory, to: s.target, config: s.file };
  actual.mkdirSync(s.target, { mode: 0o700 });
  const destination = join(s.target, 'state.json'), before = JSON.stringify(existing);
  actual.writeFileSync(destination, before, { mode: 0o600 });
  let removed = false;
  vi.mocked(existsSync).mockImplementation(path => {
    const exists = actual.existsSync(path);
    if (String(path) === source && !removed) { removed = true; actual.rmSync(source); }
    return exists;
  });
  onTestFinished(() => { vi.mocked(existsSync).mockImplementation(actual.existsSync); });
  expect(() => relocateState(s.file, s.target, true, 'move:consumer')).toThrow('State disappeared');
  expect(readTrackedConfig(s.file).state.directory).toBe(s.store.directory);
  expect(actual.readFileSync(destination, 'utf8')).toBe(before);
});

const snapshotFields = z.record(z.string(), z.unknown());
const relocationSnapshot = z.looseObject({ relocation: snapshotFields });
