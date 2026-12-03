import { expect, it } from 'vitest';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { scheduleComparison } from '../../src/schedules/schedule-comparison.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

it('keeps display-only quota host and full-age drift quiet while preserving a configured host signal for SUP', () => {
  const first = digestFixture();
  const template = first.digest!.sensors[0];
  first.digest!.sensors.push(
    { ...template, id: 'host-load', data: { cpus: 8, load5: 4.7, cpuPercent: 64, disk: { path: '/controlled', observedAt: '2026-11-20T15:00:00Z', availableBytes: 610e9, totalBytes: 980e9, availablePercent: 62 } } },
    { ...template, id: 'board', data: { tasks: 1, actionable: 1, openPrs: 1, stages: { ci: 1 }, ready: 1, waiting: 0, backlog: 0,
      snapshot: { tasks: [{ issue: 101, stage: 'ci', startedAt: '2026-11-20T11:42:00Z',
        stalled: { line: 'stalled', since: '2026-11-20T14:40:00Z', ageBaseline: 'triage', ownReturns: 0, externalReturns: 0, advice: null, reaction: null } }] } } },
  );
  const next = structuredClone(first);
  next.digest!.observedAt = '2026-11-20T15:01:00Z';
  (next.digest!.sensors[0].data as CapacitySnapshot).products[0].quota.pools[0].windows[0].remaining_percent = 44;
  Object.assign(next.digest!.sensors[1].data!, { load5: 4.8, cpuPercent: 65 });
  const compare = (message: typeof first) => scheduleComparison(message.digest!, undefined, 0, 60000).data;
  expect(humanDigest(next, 'ru', 'UTC')).not.toBe(humanDigest(first, 'ru', 'UTC'));
  expect(humanDigest(first, 'ru', 'UTC')).toContain('в работе 3 ч 18 мин при норме 1 ч');
  expect(humanDigest(next, 'ru', 'UTC')).toContain('в работе 3 ч 19 мин при норме 1 ч');
  expect(compare(next)).toBe(compare(first));
  Object.assign(next.digest!.sensors[1].data!, { load5: 16 });
  next.digest!.sensors[1].actNow = true;
  next.digest!.sensors[1].thresholds = [{ path: 'load5', above: 15, value: 16 }];
  expect(compare(next)).not.toBe(compare(first));
  expect(compactDigest(next.digest!)).toContain('host load 16.0 (5m) / 8 CPU; CPU: 65.0% (load5 above 15)');
  expect(compactDigest(next.digest!, true)).toContain('host-load · load5=16 > 15.');
  expect(humanDigest(next, 'ru', 'UTC')).not.toContain('⚠️ Требуется действие');
});
