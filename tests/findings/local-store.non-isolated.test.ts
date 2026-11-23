import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { localRecords, writeLocalRecord } from '../../src/findings/local-store.js';
import { changeLocalFinding, localInventory } from '../../src/findings/local-service.js';
import { initializedInstallation, stateInstallation } from '../fixtures/configuration/state-installation.js';

const at = Date.parse('2026-11-17T00:00:00.000Z');
const values = { operation: 'create', class: 'race', title: 'Lost update', role: 'coordinator', session: 'actual' };

it('serializes atomic entity writes through the shared core and leaves operational facts intact', () => {
  const s = initializedInstallation(), before = s.store.read();
  const record = changeLocalFinding(s.config, values, 'Observed lost update', at);
  const path = join(s.store.directory, 'findings', `${record.id}.json`);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(record);
  expect(readdirSync(join(s.store.directory, 'findings'))).toEqual([`${record.id}.json`]);
  expect(s.store.read()).toEqual(before);
  expect(localRecords(s.config).findings).toEqual([record]);
  mkdirSync(join(s.store.directory, 'writer.lock'));
  mkdirSync(join(s.store.directory, 'writer.lock/unknown-owner'));
  expect(() => changeLocalFinding(s.config, values, 'Concurrent writer', at)).toThrow('writer active');
});

it('refuses to read findings from an uninitialized installation', () => {
  const { config } = stateInstallation();
  expect(() => localRecords(config)).toThrow('unknown');
});

it('refuses malformed findings, foreign filenames and dangling relationships', () => {
  const s = initializedInstallation();
  const record = changeLocalFinding(s.config, values, 'Observed lost update', at);
  const path = join(s.store.directory, 'findings', `${record.id}.json`);
  writeFileSync(path, '{}', { mode: 0o600 });
  expect(() => localRecords(s.config)).toThrow('malformed');
  writeFileSync(path, JSON.stringify({ ...record, id: 'another' }));
  expect(() => localRecords(s.config)).toThrow('filename');
  writeFileSync(path, JSON.stringify(record)); chmodSync(path, 0o644);
  expect(() => localRecords(s.config)).toThrow('not private');
  chmodSync(path, 0o600);
  mkdirSync(join(s.store.directory, 'observations'), { mode: 0o700 });
  writeFileSync(join(s.store.directory, 'observations/O-1.json'), JSON.stringify({ schemaVersion: 1, kind: 'observation', id: 'O-1',
    text: 'Evidence', observedAt: null, recordedAt: new Date(at).toISOString(), classification: 'unknown', findings: ['missing'], sources: [] }), { mode: 0o600 });
  expect(() => localRecords(s.config)).toThrow('unknown finding');
});

it('enforces finite file and byte budgets before writes and refuses symlinked entity paths', () => {
  const s = initializedInstallation(), before = s.store.read();
  s.config.state.maxFiles = 2;
  expect(() => changeLocalFinding(s.config, values, 'Evidence', at)).toThrow('entry budget');
  s.config.state.maxFiles = 100; s.config.state.maxAreaBytes = 100;
  expect(() => changeLocalFinding(s.config, values, 'Evidence', at)).toThrow('byte budget');
  s.config.state.maxAreaBytes = 1000000;
  const record = changeLocalFinding(s.config, values, 'Evidence', at);
  const outside = join(s.temp.path, 'outside.json'); writeFileSync(outside, JSON.stringify(record));
  symlinkSync(outside, join(s.store.directory, 'findings/linked.json'));
  expect(() => writeLocalRecord(s.config, () => record)).toThrow('symlink');
  expect(s.store.read()).toEqual(before);
});

it('keeps an unfinished restore inventory unknown instead of reporting zero local findings', () => {
  const s = initializedInstallation();
  s.store.update((state, save) => {
    state!.stop = { active: true, source: 'OWNER STOP retained during restore' };
    state!.pending = [{ id: 'verify-source', source: 'snapshot', obligation: 'Read back the restored finding' }];
    state!.restoration = { source: 'verified-snapshot', files: ['findings/F-source.json'] };
    save(state!);
  });
  const before = readFileSync(join(s.store.directory, 'state.json'), 'utf8');
  const inventory = localInventory(s.config, at);
  expect(inventory).toMatchObject({ status: 'unknown', counts: null, items: [] });
  expect(inventory.reason).toContain('maintenance pending');
  expect(readFileSync(join(s.store.directory, 'state.json'), 'utf8')).toBe(before);
});

it('rechecks the core after a health snapshot instead of serving records from a reset or missing installation', () => {
  const s = initializedInstallation();
  changeLocalFinding(s.config, values, 'Observed lost update', at);
  const health = localRecords(s.config).health;
  s.store.update((state, save) => { state!.lifecycle = 'uninitialized'; save(state!); });
  expect(() => localRecords(s.config)).toThrow('installation not initialized');
  expect(() => localRecords(s.config, health)).toThrow('installation state changed');
  rmSync(join(s.store.directory, 'state.json'));
  expect(() => localRecords(s.config, health)).toThrow('installation state changed');
  expect(readdirSync(join(s.store.directory, 'findings'))).toHaveLength(1);
});
