import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { desiredScenario } from '../fixtures/operational-config-fixture.js';
import { writeDesired } from '../../src/config/desired-config.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { acquireLock } from '../../src/platform/node-lock.js';

it('refuses unknown paths, identity relocation and conflicting writers without changing desired values', () => {
  const s = desiredScenario(), before = readFileSync(s.file, 'utf8');
  expect(() => writeDesired(s.file, 'unowned.setting', 1, false)).toThrow('Unknown desired');
  expect(() => writeDesired(s.file, 'roles.invalid role.profile', 'default', false)).toThrow('Invalid desired');
  for (const key of ['id', 'root', 'state', 'state.directory']) expect(() => writeDesired(s.file, key, 'replacement', false)).toThrow('migration');
  const release = acquireLock(`${s.file}.lock`)!;
  try { expect(() => writeDesired(s.file, 'ci.runners', 2, false)).toThrow('writer active'); }
  finally { release(); }
  expect(readFileSync(s.file, 'utf8')).toBe(before);
});

it('requires explicit legacy migration and leaves repeated desired writes unchanged', () => {
  const s = desiredScenario();
  const { id, ...settings } = s.config;
  writeFileSync(s.file, stringify({ projects: { [id]: settings } }));
  expect(() => writeDesired(s.file, 'ci.runners', 2, false)).toThrow('Migrate legacy');
  writeFileSync(s.file, stringify(s.config));
  writeDesired(s.file, 'ci.runners', 2, false);
  const after = readFileSync(s.file, 'utf8');
  writeDesired(s.file, 'ci.runners', 2, false);
  expect(readFileSync(s.file, 'utf8')).toBe(after);
  expect(readTrackedConfig(s.file).ci.runners).toBe(2);
});
