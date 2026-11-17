import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { localFindingsSensor } from '../../src/sensors/local-findings.js';
import * as service from '../../src/findings/local-service.js';
import { initializedInstallation, stateInstallation } from '../fixtures/configuration/state-installation.js';

const base = Date.parse('2026-11-17T00:00:00.000Z'), day = 86400000;
afterEach(() => vi.useRealTimers());

it('adapts the canonical local counts and bounded actionable IDs without changing core authority', () => {
  vi.useFakeTimers(); vi.setSystemTime(base + 2 * day);
  const s = initializedInstallation(), before = s.store.read();
  const values = { role: 'coordinator', session: 'actual' };
  const records = Array.from({ length: 7 }, (_, index) => service.changeLocalFinding(s.config,
    { ...values, operation: 'create', class: 'race', title: `Failure ${index}\n${'detail '.repeat(50)}` }, 'Observed failure', base));
  for (const [status, now] of [['fixing', base], ['verifying', base], ['closed', base + day]] as const) {
    service.changeLocalFinding(s.config, { ...values, operation: 'status', id: records[0].id, status }, 'Runtime evidence', now);
  }
  service.changeLocalFinding(s.config, { ...values, operation: 'occurrence', id: records[1].id }, 'Observed recurrence', base);
  service.changeLocalFinding(s.config, { ...values, operation: 'observe' }, 'Unknown time stays unknown', base + 2 * day);
  service.changeLocalFinding(s.config, { ...values, operation: 'observe', 'observed-at': new Date(base + 2 * day - 3600000).toISOString() }, 'Recent signal', base + 2 * day);
  const query = vi.spyOn(service, 'localInventory');
  const data = localFindingsSensor.read(s.config, s.config.id);
  expect(data.counts).toEqual({ total: 7, unresolved: 6, repeated: 1, stale: 6, recentObservations: 1, unknownObservationTimes: 1 });
  expect(data.top).toHaveLength(5);
  expect(data.top.every(item => item.title.length <= 160 && !item.title.includes('\n'))).toBe(true);
  expect(data.top.every(item => item.status === 'open' && item.stale && item.id !== records[0].id)).toBe(true);
  expect(data.health).toMatchObject({ valid: true, initialized: true, complete: true, violationCount: 0 });
  expect(query).toHaveBeenCalledOnce();
  expect(localFindingsSensor.schema.parse(data)).toEqual(data);
  expect(s.store.read()).toEqual(before);
});

it('keeps absent or invalid inventory counts unknown while exposing observed health violations', () => {
  const s = stateInstallation();
  const missing = localFindingsSensor.read(s.config, s.config.id);
  expect(missing).toMatchObject({ status: 'unknown', counts: null, top: [], health: { initialized: false, valid: false } });
  expect(missing.health!.violationCount).toBeGreaterThan(0);
  s.store.initialize(); s.config.state.maxAreaBytes = 1;
  const oversized = localFindingsSensor.read(s.config, s.config.id);
  expect(oversized).toMatchObject({ status: 'unknown', counts: null, health: { valid: false } });
  expect(oversized.health!.violations).toContain('Area byte budget exceeded: core');
  expect(z.fromJSONSchema(z.toJSONSchema(localFindingsSensor.schema)).safeParse(oversized).success).toBe(true);
});

it('does not report unobserved directory health as zero and refuses a foreign installation selector', () => {
  const s = stateInstallation();
  const link = join(s.temp.path, 'managed-link'); symlinkSync(s.temp.path, link); s.config.state.directory = link;
  expect(localFindingsSensor.read(s.config, s.config.id)).toMatchObject({ status: 'unknown', counts: null, health: null, top: [] });
  expect(() => localFindingsSensor.read(s.config, 'foreign')).toThrow('identity mismatch');
});
