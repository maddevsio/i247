import { readJsonMapping } from '../fixtures/input/json-mapping.js';
import { appendFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { stoppedInstallation } from '../fixtures/configuration/state-installation.js';
import { resetState } from '../../src/state/state-maintenance.js';
import { finishSnapshot, verifiedSnapshot } from '../../src/state/state-snapshot.js';
import { localHandovers } from '../../src/state/local-handovers.js';
import * as health from '../../src/state/directory-health.js';

function snapshot() {
  const s = stoppedInstallation(); resetState(s.config, 'all', 'destroy:consumer:all');
  const directory = `${s.store.directory}.snapshot`, manifest = join(directory, 'snapshot.json');
  return { ...s, directory, manifest };
}

it.each(['unknown-file', 'incomplete-manifest', 'foreign-identity'])('refuses %s without changing active state', condition => {
  const s = snapshot(), before = readFileSync(join(s.store.directory, 'state.json'), 'utf8');
  const manifest = readJsonMapping(readFileSync(s.manifest, 'utf8'));
  if (condition === 'unknown-file') writeFileSync(join(s.directory, 'unknown'), 'preserve', { mode: 0o600 });
  else {
    if (condition === 'incomplete-manifest') manifest.files = [];
    else manifest.installation = randomUUID();
    writeFileSync(s.manifest, JSON.stringify(manifest));
  }
  expect(() => verifiedSnapshot(s.config, s.directory)).toThrow();
  expect(readFileSync(join(s.store.directory, 'state.json'), 'utf8')).toBe(before);
});

it('preserves completed manifests when a smaller desired budget prevents generating a replacement', () => {
  const s = snapshot(), original = readFileSync(s.manifest, 'utf8'), installation = s.store.read()!.installation.id;
  s.config.state.maxAreaBytes = 1;
  expect(() => finishSnapshot(s.config, s.directory, ['state.json'], 'all', installation)).toThrow('byte budget');
  expect(readFileSync(s.manifest, 'utf8')).toBe(original);
});

it('rechecks manifest bytes after inventory so a concurrent change cannot bypass the read budget', () => {
  const s = snapshot(), inventory = health.directoryInventory;
  s.config.state.maxAreaBytes = statSync(join(s.directory, 'state.json')).size * 2;
  const spy = vi.spyOn(health, 'directoryInventory').mockImplementationOnce((...args) => {
    const result = inventory(...args); appendFileSync(s.manifest, ' '.repeat(s.config.state.maxAreaBytes + 1)); return result;
  });
  onTestFinished(() => spy.mockRestore());
  expect(() => verifiedSnapshot(s.config, s.directory)).toThrow('manifest exceeds byte budget');
});

it('preserves role/session checkpoints when the newly desired retention bound is below a valid snapshot', () => {
  const s = stoppedInstallation(), handovers = localHandovers(s.config);
  for (const session of ['actual-first', 'actual-second']) handovers.append({ role: 'implementer', session, recordedAt: new Date().toISOString(), text: 'Observed role context' });
  resetState(s.config, 'all', 'destroy:consumer:all');
  s.config.state.maxHandovers = 1;
  expect(() => verifiedSnapshot(s.config, `${s.store.directory}.snapshot`)).toThrow('handovers exceed');
  s.config.state.maxHandovers = 2;
  expect(Object.keys(verifiedSnapshot(s.config, `${s.store.directory}.snapshot`).state.handovers)).toHaveLength(2);
});
