import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stateInstallation } from '../fixtures/configuration/state-installation.js';
import { importStateRecords } from '../../src/state/state-import.js';
import { reconcileApplication } from '../../src/config/config-application.js';

function observed() {
  const s = stateInstallation(), path = join(s.temp.path, 'source.json');
  const write = (facts: object) => writeFileSync(path, JSON.stringify({ schemaVersion: 1, project: s.config.id, observedAt: new Date().toISOString(), source: 'Explicit observed source', ...facts }));
  s.store.initialize();
  return { ...s, path, write, apply: () => importStateRecords(s.config, path, true) };
}

it('merges observed pending, application and session facts idempotently and refuses conflicting replacement', () => {
  const s = observed(), application = reconcileApplication({ ...s.config, workflow: readTrackedConfig('tests/fixtures/configuration/legacy-bootstrap.yaml').workflow });
  const pending = [{ id: 'loan', source: 'Guard', obligation: 'return loan' }];
  const binding = { threadId: 'actual', source: 'T3 readback', observedAt: new Date().toISOString(), status: 'registered' };
  s.write({ pending, application, bindings: { constructor: binding } }); s.apply();
  s.write({ pending, application, bindings: { constructor: binding }, source: 'Same facts reobserved' }); s.apply();
  expect(s.store.read()).toMatchObject({ pending, application, bindings: { constructor: binding } });
  const before = readFileSync(join(s.store.directory, 'state.json'), 'utf8');
  for (const [facts, message] of [
    [{ pending: [{ ...pending[0], obligation: 'different external action' }] }, 'obligation conflict'],
    [{ application: { ...application, latestConsumedRevision: 'conflicting-receipt' } }, 'receipt conflict'],
    [{ bindings: { constructor: { ...binding, threadId: 'replacement' } } }, 'Binding conflict'],
  ] as const) {
    s.write(facts); expect(s.apply).toThrow(message);
    expect(readFileSync(join(s.store.directory, 'state.json'), 'utf8')).toBe(before);
  }
  s.store.update((state, save) => { state!.stop = { active: true, source: 'OWNER STOP' }; save(state!); });
  s.write({ stop: { active: false, source: 'Old resume' } }); expect(s.apply).toThrow('cannot clear');
});

it('keeps the latest actual checkpoint per role/session and refuses invalid keys or capacity loss', () => {
  const s = observed(), key = JSON.stringify(['implementer', 'actual-session']);
  const checkpoint = { role: 'implementer', session: 'actual-session', source: 'Observed role checkpoint', recordedAt: '2026-11-16T09:00:00Z', text: 'Pending loan remains' };
  s.write({ handovers: { [key]: checkpoint } }); s.apply();
  s.write({ handovers: { [key]: { ...checkpoint, recordedAt: '2026-11-16T09:00:00.100Z', text: 'Latest STOP checkpoint' } } }); s.apply();
  s.write({ handovers: { [key]: checkpoint }, source: 'Late arrival' }); s.apply();
  expect(s.store.read()?.handovers[key].text).toBe('Latest STOP checkpoint');
  s.write({ handovers: { wrong: checkpoint } }); expect(s.apply).toThrow('actual role/session');
  s.config.state.maxHandovers = 1;
  const replacement = { ...checkpoint, session: 'replacement-session' };
  s.write({ handovers: { [JSON.stringify([replacement.role, replacement.session])]: replacement } }); expect(s.apply).toThrow('bound');
  expect(s.store.read()?.handovers[key].text).toBe('Latest STOP checkpoint');
});

it('refuses missing sources, oversized or nonregular input and foreign/future evidence before mutation', () => {
  const s = observed();
  expect(() => importStateRecords(s.config)).toThrow('explicit');
  const directory = join(s.temp.path, 'directory'); mkdirSync(directory);
  expect(() => importStateRecords(s.config, directory)).toThrow('regular');
  for (const facts of [{ project: 'foreign' }, { observedAt: new Date(Date.now() + 60000).toISOString() }]) {
    s.write(facts); expect(s.apply).toThrow('project/time');
  }
  s.config.state.maxAreaBytes = 1;
  expect(s.apply).toThrow('byte budget');
  const absent = stateInstallation(), source = join(absent.temp.path, 'source.json');
  writeFileSync(source, JSON.stringify({ schemaVersion: 1, project: absent.config.id, source: 'Observed source', observedAt: new Date().toISOString() }));
  expect(() => importStateRecords(absent.config, source, true)).toThrow('Initialize/restore');
});

it('requires the recorded recovery source before resuming a pending import journal', () => {
  const s = observed(); s.write({});
  s.store.update((state, save) => { state!.restoration = { source: 'import:another-observed-source', files: [] }; save(state!); });
  expect(s.apply).toThrow('Another recovery source');
  expect(s.store.read()?.restoration?.source).toBe('import:another-observed-source');
});
