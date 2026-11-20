import { expect, it } from 'vitest';
import { scheduleComparison } from '../../src/schedules/schedule-comparison.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

it('ignores percentage drift while retaining threshold crossings, exhaustion and unknownness without mutating input', () => {
  const report = digestFixture().digest!;
  const sensor = report.sensors[0];
  const data = sensor.data as CapacitySnapshot;
  const window = data.products[0].quota.pools[0].windows[0];
  const before = structuredClone(report);
  const initial = scheduleComparison(report, undefined, 0, 60000).data;
  expect(report).toEqual(before);
  window.remaining_percent = 44;
  expect(scheduleComparison(report, undefined, 0, 60000).data).toBe(initial);
  sensor.actNow = true;
  expect(scheduleComparison(report, undefined, 0, 60000).data).not.toBe(initial);
  sensor.actNow = false;
  window.remaining_percent = 0;
  expect(scheduleComparison(report, undefined, 0, 60000).data).not.toBe(initial);
  window.remaining_percent = null;
  expect(scheduleComparison(report, undefined, 0, 60000).data).not.toBe(initial);
});


it('compares a command-backed capacity failure as unavailable without reading null products or changing known history', () => {
  const report = digestFixture().digest!;
  const observed = scheduleComparison(report, undefined, 0, 60000);
  const previous = { at: 0, data: observed.data, active: false, failed: false, known: observed.known };
  const sensor = report.sensors[0];
  Object.assign(sensor, { status: 'unavailable', data: null, actNow: null, thresholds: [], reason: 'command exited with code 2' });
  const before = structuredClone(report), history = structuredClone(previous);
  const failed = scheduleComparison(report, previous, 1000, 60000);
  expect(failed.data).toBe('capacity: unavailable · act-now=unknown\n');
  expect(failed.known).toEqual(observed.known);
  expect(report).toEqual(before);
  expect(previous).toEqual(history);
  Object.assign(sensor, { reason: 'command exited with code 2 on a later attempt' });
  expect(scheduleComparison(report, previous, 2000, 60000).data).toBe(failed.data);
});

it('preserves unavailable reset times and compares known resets at minute precision', () => {
  const report = digestFixture().digest!;
  const reason = { key: 'codex/300', strategy: 'stop', reset: null as string | null };
  Object.assign(report.sensors[0].data as CapacitySnapshot, { throttling: { [report.project]: { reasons: [reason] } } });
  const compare = () => scheduleComparison(report, undefined, 0, 60000).data;
  expect(compare()).toContain('["codex/300","stop",null,null,null,null,null]');
  reason.reset = '2026-11-20T15:45:01Z';
  const first = compare();
  expect(first).toContain('2026-11-20T15:45');
  reason.reset = '2026-11-20T15:45:59Z';
  expect(compare()).toBe(first);
});
