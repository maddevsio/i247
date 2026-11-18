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
