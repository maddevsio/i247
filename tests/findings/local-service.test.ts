import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { changeLocalFinding, localInventory } from '../../src/findings/local-service.js';
import { initializedInstallation } from '../fixtures/configuration/state-installation.js';

const now = Date.parse('2026-11-17T00:00:00.000Z');
const actor = { role: 'coordinator', session: 'actual' };

it('preserves the full existing evidence when an appended occurrence exceeds the owned-area budget', () => {
  const s = initializedInstallation();
  const record = changeLocalFinding(s.config, { ...actor, operation: 'create', class: 'race', title: 'Lost update' }, 'Original evidence', now);
  const path = join(s.store.directory, 'findings', `${record.id}.json`), original = readFileSync(path, 'utf8');
  const bytes = localInventory(s.config, now).health!.bytes;
  s.config.state.maxAreaBytes = Math.max(bytes.core, bytes.findings) + 100;
  expect(() => changeLocalFinding(s.config, { ...actor, operation: 'occurrence', id: record.id }, 'x'.repeat(4000), now + 1)).toThrow('byte budget exceeded');
  expect(readFileSync(path, 'utf8')).toBe(original);
  expect(readdirSync(join(s.store.directory, 'findings'))).toEqual([`${record.id}.json`]);
  expect(localInventory(s.config, now).counts).toMatchObject({ total: 1, repeated: 0 });
});

it('refuses clock rollback without replacing newer finding history', () => {
  const s = initializedInstallation();
  const record = changeLocalFinding(s.config, { ...actor, operation: 'create', class: 'race', title: 'Lost update' }, 'Actual evidence', now);
  expect(() => changeLocalFinding(s.config, { ...actor, operation: 'update', id: record.id, title: 'Older correction' }, 'Older evidence', now - 1)).toThrow('newer evidence');
  expect(localInventory(s.config, now).items[0]).toMatchObject(record);
});

it('keeps observation times explicit and refuses future claims before persisting any observation', () => {
  const s = initializedInstallation();
  expect(() => changeLocalFinding(s.config, { ...actor, operation: 'observe', 'observed-at': new Date(now + 1).toISOString() }, 'Future claim', now)).toThrow('future occurrence');
  expect(localInventory(s.config, now).observations).toEqual([]);
  const evidence = changeLocalFinding(s.config, { ...actor, operation: 'observe', 'observed-at': new Date(now - 1).toISOString(), classification: 'informational' }, 'Observed signal', now);
  const inventory = localInventory(s.config, now);
  expect(inventory.observations).toEqual([evidence]);
  expect(inventory.counts).toMatchObject({ total: 0, unresolved: 0, recentObservations: 1, unknownObservationTimes: 0 });
});
