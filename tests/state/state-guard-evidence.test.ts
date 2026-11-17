import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { readGuardEvidence } from '../../src/state/state-guard-evidence.js';

it('requires an explicit bounded current inventory with matching installation and honest observation times', () => {
  const { temp, config, store } = stoppedInstallation(), state = store.read()!;
  const source = join(temp.path, 'guards.json');
  const record = { schemaVersion: 1, project: config.id, installation: state.installation.id, source: 'Current verified complete process inventory', complete: true, observedAt: new Date().toISOString(), guards: state.guards };
  expect(readGuardEvidence(config, state.installation.id)).toBeUndefined();
  writeFileSync(source, JSON.stringify(record));
  expect(readGuardEvidence(config, state.installation.id, source)).toEqual(state.guards);
  expect(() => readGuardEvidence(config, '87bb1139-fd45-409d-9ee0-d1a7dbb799ec', source)).toThrow('installation mismatch');
  writeFileSync(source, JSON.stringify({ ...record, project: 'other' }));
  expect(() => readGuardEvidence(config, state.installation.id, source)).toThrow('installation mismatch');
  const future = new Date(Date.now() + 60000).toISOString();
  for (const changed of [{ ...record, observedAt: future }, { ...record, guards: { writer: { ...state.guards.writer, observedAt: future } } }]) {
    writeFileSync(source, JSON.stringify(changed));
    expect(() => readGuardEvidence(config, state.installation.id, source)).toThrow('future');
  }
  writeFileSync(source, JSON.stringify({ ...record, complete: false }));
  expect(() => readGuardEvidence(config, state.installation.id, source)).toThrow();
  mkdirSync(join(temp.path, 'directory'));
  expect(() => readGuardEvidence(config, state.installation.id, join(temp.path, 'directory'))).toThrow('bounded regular');
  config.state.maxAreaBytes = 1;
  expect(() => readGuardEvidence(config, state.installation.id, source)).toThrow('bounded regular');
});
