import { expect, it } from 'vitest';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import { evaluateTeamAdvice } from '../../src/sensors/team-advice.js';
import { configuration } from '../fixtures/config-fixture.js';

it('summarizes availability, threshold facts and budget policy without raw counters or resets', () => {
  const report = digestFixture().digest!;
  const capacity = report.sensors[0];
  const data = capacity.data as CapacitySnapshot;
  data.products.push({ ...data.products[0], product: 'claude' });
  report.sensors.push({ ...capacity, actNow: false, id: 'flow', data: { waitingMinutes: 4, greenWaiting: 2, greenPrs: [1, 2], decidedWaiting: 0, decidedPrs: [], deliveringPrs: [], idleRunners: 1, runners: 1, readyWaiting: 0, freeSlots: 1 } });
  expect(compactDigest(report)).toContain('Capacity\ncodex: available\nclaude: available');
  expect(compactDigest(report)).toContain('GitHub: limit requests until the budget recovers.\n\nflow: ');
  expect(compactDigest(report)).not.toMatch(/4000|5000|45%|reset/);
  expect(compactDigest(report)).not.toContain(' · ');
  capacity.actNow = true;
  expect(compactDigest(report)).toContain('Capacity: configured threshold crossed.');
  expect(compactDigest(report)).not.toContain('inspect status');
  capacity.actNow = null;
  expect(compactDigest(report)).not.toContain('act-now=unknown');
});

it('keeps unavailable sensors and host-load summaries in their own named sections', () => {
  const report = digestFixture().digest!;
  report.sensors[0].status = 'unavailable';
  expect(compactDigest(report)).toContain('capacity: unavailable; act-now=no');
  report.sensors[0].id = 'host-load';
  report.sensors[0].status = 'observed';
  report.sensors[0].data = { load5: 2, cpus: 4 };
  expect(compactDigest(report)).toBe('\n');
  report.sensors[0].actNow = true;
  report.sensors[0].thresholds = [{ path: 'load5', above: 1, value: 2 }];
  expect(compactDigest(report)).toContain('host load 2.0 (5m) / 4 CPU; CPU: unknown (load5 above 1)');
  expect(compactDigest(report)).not.toContain('inspect status');
});

it('keeps absent thread facts quiet and reports a configured crossing without inventing queue state', () => {
  const report = digestFixture().digest!;
  const sensor = report.sensors[0];
  sensor.id = 'thread-observation'; sensor.data = null; sensor.actNow = null;
  const before = structuredClone(report);
  expect(compactDigest(report)).toBe('\n');
  expect(report).toEqual(before);
  sensor.actNow = true;
  expect(compactDigest(report)).toBe('Thread attention: configured thread threshold crossed. Queue/approval state is unverified; inspect status before intervention.\n');
  expect(sensor.data).toBeNull();
});

it('renders the shared evaluation once after all sensor sections without replacing unknown facts', () => {
  const report = digestFixture().digest!;
  report.sensors.push({ ...report.sensors[0], id: 'other', status: 'unavailable' });
  report.teamAdvice = evaluateTeamAdvice({ config: configuration(), settings: { desiredProductive: 2, workerRoles: ['implementer'], routes: [] },
    now: 0, board: null, capacity: undefined, core: undefined, facts: null, runtime: null });
  const evaluation = report.teamAdvice;
  const text = compactDigest(report);
  expect(text.split('Team:')).toHaveLength(2);
  expect(text).toContain('other: unavailable; act-now=no\nTeam: productive=unknown waiting=unknown unknown=unknown desired=2');
  expect(report.teamAdvice).toBe(evaluation);
  expect(text).not.toContain(' · ');
});
