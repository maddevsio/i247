import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { findingAreas } from '../../src/findings/local-areas.js';
import { directoryHealth } from '../../src/state/directory-health.js';
import { cleanState } from '../../src/state/state-maintenance.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';

it('registers both schemas with real directory checks and preserves historical observations during cleanup', () => {
  const s = initializedInstallation(), areas = findingAreas();
  const record = { schemaVersion: 1, kind: 'observation', id: 'O-1', text: 'Old evidence', observedAt: null,
    recordedAt: '2026-01-01T00:00:00.000Z', classification: 'unknown', findings: [], sources: [] };
  for (const area of areas) mkdirSync(join(s.store.directory, area.name), { mode: 0o700 });
  const path = join(s.store.directory, 'observations/O-1.json');
  writeFileSync(path, JSON.stringify(record), { mode: 0o600 });
  writeFileSync(join(s.store.directory, 'findings/bad.json'), '{}', { mode: 0o600 });
  const health = directoryHealth(s.config, areas);
  expect(health.violations).toEqual(['malformed: findings/bad.json']);
  expect(health.files.find(file => file.path === 'observations/O-1.json')).toMatchObject({ kind: 'observations', eligible: false });
  expect(cleanState(s.config, true, areas).removed).toEqual([]);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(record);
  expect(areas[0].disposable({}, Date.now())).toBe(false);
  expect(areas[1].validate({})).toBe(false);
});
