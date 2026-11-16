import { expect, it } from 'vitest';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

it('separates providers, GitHub budgets and other sensors without emoji or joined lines', () => {
  const report = digestFixture().digest!;
  const capacity = report.sensors[0];
  const data = capacity.data as CapacitySnapshot;
  data.products.push({ ...data.products[0], product: 'claude' });
  report.sensors.push({ ...capacity, actNow: false, id: 'flow', data: { waitingMinutes: 4, greenWaiting: 2, greenPrs: [1, 2], decidedWaiting: 0, decidedPrs: [], deliveringPrs: [], idleRunners: 1, runners: 1, readyWaiting: 0, freeSlots: 1 } });
  expect(compactDigest(report)).toContain('capacity:\ncodex available 5h 45% left open reset 2026-11-20T15:45Z\nclaude available');
  expect(compactDigest(report)).toContain('\n\nGitHub REST 4000/5000; GitHub GraphQL 10/5000\nact-now=no\n\nflow: ');
  expect(compactDigest(report)).not.toContain(' · ');
  capacity.actNow = true;
  expect(compactDigest(report)).toContain('act-now=yes');
  capacity.actNow = null;
  expect(compactDigest(report)).toContain('act-now=unknown');
});

it('keeps unavailable sensors and host-load summaries in their own named sections', () => {
  const report = digestFixture().digest!;
  report.sensors[0].status = 'unavailable';
  expect(compactDigest(report)).toContain('capacity: unavailable; act-now=no');
  report.sensors[0].id = 'host-load';
  report.sensors[0].status = 'observed';
  report.sensors[0].data = { load5: 2, cpus: 4 };
  expect(compactDigest(report)).toBe('host load 2.0 (5m) / 4 CPU; CPU: unknown\n');
});
