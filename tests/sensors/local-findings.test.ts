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

it('runs the registered sensor through sense, audience thresholds, text rendering and compact digests', async () => {
  const { sense, renderSense } = await import('../../src/sensors/sense.js');
  const { compactDigest } = await import('../../src/notifications/compact-digest.js');
  const { sensorConfigSchema } = await import('../../src/config/sensor-config.js');
  vi.useFakeTimers(); vi.setSystemTime(base + 2 * day);
  const s = initializedInstallation();
  const values = { role: 'coordinator', session: 'actual' };
  const record = service.changeLocalFinding(s.config, { ...values, operation: 'create', class: 'race', title: 'Lost update' }, 'Observed failure', base);
  service.changeLocalFinding(s.config, { ...values, operation: 'occurrence', id: record.id }, 'Recurred', base);
  s.config.sensors = { 'local-findings': sensorConfigSchema.parse({ audience: ['coordinator'], thresholds: [{ path: 'counts.repeated', above: 0 }, { path: 'counts.stale', above: 0 }] }) };
  const query = vi.spyOn(service, 'localInventory').mockClear();
  const report = await sense(s.config, s.config.id, 'local-findings', 'coordinator');
  expect(query).toHaveBeenCalledOnce();
  expect(report.sensors[0].thresholds).toEqual([{ path: 'counts.repeated', above: 0, value: 1 }, { path: 'counts.stale', above: 0, value: 1 }]);
  const text = renderSense(report);
  expect(text).toContain('local-findings: observed; unresolved=1 repeated=1 stale=1 observations-recent=0 time-unknown=0; health ok');
  expect(text).toContain(`top: ${record.id} stale`);
  expect(text).toContain('act-now=yes');
  expect(compactDigest(report)).toContain(text.trim().replaceAll(' · ', '; '));
  expect((await sense(s.config, s.config.id, 'local-findings', 'reviewer')).sensors).toEqual([]);
  s.config.sensors['local-findings'].enabled = false;
  expect((await sense(s.config, s.config.id, 'local-findings', 'coordinator')).sensors).toEqual([]);
  expect(query).toHaveBeenCalledOnce();
});

it('renders known empty inventory separately from unavailable counts and health without false zeroes', async () => {
  const { sense, renderSense } = await import('../../src/sensors/sense.js');
  const { compactDigest } = await import('../../src/notifications/compact-digest.js');
  const { sensorConfigSchema } = await import('../../src/config/sensor-config.js');
  const s = stateInstallation();
  s.config.sensors = { 'local-findings': sensorConfigSchema.parse({ thresholds: [{ path: 'counts.unresolved', above: 0 }] }) };
  const missing = await sense(s.config, s.config.id, 'local-findings');
  expect(renderSense(missing)).toContain('local-findings: unknown; counts unknown; health invalid');
  expect(renderSense(missing)).toContain('act-now=unknown');
  expect(compactDigest(missing)).not.toContain('unresolved=0');
  s.store.initialize();
  const empty = await sense(s.config, s.config.id, 'local-findings');
  expect(renderSense(empty)).toContain('local-findings: observed; unresolved=0 repeated=0 stale=0');
  expect(renderSense(empty)).toContain('health ok · act-now=no');
  const link = join(s.temp.path, 'unobservable'); symlinkSync(s.temp.path, link); s.config.state.directory = link;
  const unknown = await sense(s.config, s.config.id, 'local-findings');
  expect(renderSense(unknown)).toContain('counts unknown; health unknown');
  expect(unknown.sensors[0].thresholds).toEqual([]);
  expect(renderSense({ ...unknown, sensors: [{ ...unknown.sensors[0], actNow: null }] })).toContain('act-now=unknown');
});

it('signals observed state-health violations while preserving unknown entity counts in the digest', async () => {
  const { sense, renderSense } = await import('../../src/sensors/sense.js');
  const { sensorConfigSchema } = await import('../../src/config/sensor-config.js');
  const s = initializedInstallation(); s.config.state.maxAreaBytes = 1;
  s.config.sensors = { 'local-findings': sensorConfigSchema.parse({ thresholds: [{ path: 'health.violationCount', above: 0 }] }) };
  const report = await sense(s.config, s.config.id, 'local-findings');
  expect(report.sensors[0].actNow).toBe(true);
  expect(report.sensors[0].thresholds[0]).toMatchObject({ path: 'health.violationCount', value: expect.any(Number) });
  expect(renderSense(report)).toContain('counts unknown; health invalid');
  expect(renderSense(report)).toContain('act-now=yes');
});

it('collects and renders both real sensor cases together without a thread-runtime fallback or authority mutation', async () => {
  const { sense, renderSense } = await import('../../src/sensors/sense.js');
  const { compactDigest } = await import('../../src/notifications/compact-digest.js');
  const { sensorConfigSchema } = await import('../../src/config/sensor-config.js');
  const s = initializedInstallation(), before = s.store.read();
  delete s.config.scheduling;
  const audience = [s.config.topology.entrypoint];
  s.config.sensors = {
    'local-findings': sensorConfigSchema.parse({ audience }),
    'thread-observation': sensorConfigSchema.parse({ audience }),
  };
  const local = await sense(s.config, s.config.id, 'local-findings', audience[0]);
  const threads = await sense(s.config, s.config.id, 'thread-observation', audience[0]);
  const report = { ...local, sensors: [...local.sensors, ...threads.sensors] };
  expect(report.sensors.map(sensor => sensor.id)).toEqual(['local-findings', 'thread-observation']);
  expect(report.sensors.every(sensor => sensor.status === 'observed')).toBe(true);
  const text = renderSense(report), digest = compactDigest(report);
  for (const rendered of [text, digest]) {
    expect(rendered).toContain('local-findings: observed; unresolved=0 repeated=0 stale=0');
    expect(rendered).toContain('thread-observation:');
    expect(rendered).toContain('unknown');
  }
  expect(s.store.read()).toEqual(before);
});
