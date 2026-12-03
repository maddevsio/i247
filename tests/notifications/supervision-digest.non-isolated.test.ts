import { expect, it, vi } from 'vitest';
import { hostLoadSensor } from '../../src/sensors/host-load.js';
import { scheduleHealth } from '../../src/schedules/schedule-health.js';
import { supervisionLead } from '../../src/notifications/supervision-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import { throttleSchema } from '../../src/config/throttle-schema.js';
import { projectedThrottle } from '../../src/throttle/throttle-runtime.js';
import { configuration } from '../fixtures/config-fixture.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';
import type { ThrottleStatus } from '../../src/config/throttle-schema.js';

function quotaReport() {
  const report = digestFixture().digest!;
  const data = report.sensors[0].data as CapacitySnapshot & { throttling?: Record<string, ThrottleStatus> };
  const quota = data.products[0].quota;
  const window = quota.pools[0].windows[0];
  quota.observed_at = report.observedAt;
  Object.assign(window, { window_minutes: 10080, remaining_percent: 19, used_percent: 81 });
  return { report, data, quota, window };
}

function evaluate(data: ReturnType<typeof quotaReport>['data'], report: ReturnType<typeof quotaReport>['report']) {
  const rules = (belowPercent: number) => [{ windowMinutes: 10080, thresholds: [
    { id: 'low', belowPercent: belowPercent + 1, recoverPercent: belowPercent + 3, strategy: 'notify' },
    { id: 'empty', belowPercent, recoverPercent: belowPercent + 2, strategy: 'stop' },
  ] }];
  const policy = throttleSchema.parse({ providers: { codex: { windows: rules(1) }, opencode: { windows: rules(1) }, kimi: { windows: rules(1) } } });
  const config = configuration();
  config.capacity.throttle = policy;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(report.observedAt));
  const result = projectedThrottle(config, data)!;
  clock.mockRestore();
  Object.assign(data, { throttling: { [report.project]: result } });
  return result;
}

it('keeps quota advice and emits detailed percentages and reset times once', () => {
  const { report, data, quota, window } = quotaReport();
  data.products.push({ product: 'opencode', quota: { ...quota,
    pools: [{ windows: [{ ...window, remaining_percent: 0, state: 'exhausted', resets_at: '2026-11-23T00:00:00Z' }] },
      { windows: [{ ...window, remaining_percent: null }] }] } },
  { product: 'kimi', quota: { ...quota, status: 'unknown', freshness: 'last_known', reason: 'token_expired', pools: [] } },
  { product: 'claude', quota: { ...quota, status: 'unavailable', reason: 'rate_limit_backoff', pools: [] } });
  report.sensors.push({ ...report.sensors[0], id: 'thread-observation', data: { status: 'partial', subjects: [] }, actNow: null });
  const policy = evaluate(data, report);
  expect(policy.unknown).toContain('opencode/10080');
  expect(policy.unresolved['opencode/10080']).toEqual([]);
  const before = structuredClone(report);
  const delivered = compactDigest(report, true, 'ru', 'Europe/Moscow');
  expect(delivered.split('\n')[0]).toBe('OpenCode · недельная квота. Действуй: приостанови новые назначения на OpenCode до указанного сброса.');
  expect(delivered.match(/токен истёк/g)).toHaveLength(1);
  expect(delivered).toContain('токен истёк. Решай сам по доступным данным.');
  expect(delivered).toContain('kimi: неизвестно · последние известные данные');
  expect(delivered).not.toContain('Kimi · квота неизвестна');
  expect(delivered.match(/проверка квоты временно отложена/g)).toHaveLength(1);
  expect(delivered.match(/19%/g)).toHaveLength(1);
  expect(delivered.match(/23.11 03:00 GMT\+3/g)).toHaveLength(1);
  expect(delivered).not.toMatch(/адресат:|перепроверить|уведомление|Треды · очередь не измерена\. Решай/);
  expect(report).toEqual(before);
  expect(supervisionLead(report, 'en', 'UTC')).toContain('Kimi · quota unknown: token expired. Decide using the available evidence.');
});

it('keeps a complete threshold below bounds distinct from a partial lower bound', () => {
  const report = digestFixture().digest!, template = report.sensors[0];
  const queue = { visibleQueuedCount: 2, complete: false };
  const path = 'subjects.0.observation.queue.visibleQueuedCount';
  report.sensors = [{ ...template, id: 'thread-observation', data: { subjects: [{ observation: { queue } }] }, actNow: null }];
  const lead = (above: number) => supervisionLead(report, 'en', 'UTC', {
    thresholds: { 'thread-observation': [{ path, above }] },
  });
  expect(lead(2)).toContain(`${path}: unmeasured. Decide using the available evidence.`);
  report.sensors[0].thresholds = [{ path, above: 1, value: 2 }];
  expect(lead(1)).toBe(`thread-observation · ${path}=2 > 1.`);
  report.sensors[0].thresholds = [];
  queue.complete = true;
  expect(lead(2)).toContain(`${path}=2. No action required.`);
  expect(supervisionLead(report, 'ru', 'UTC')).toBe('');
  queue.complete = false;
  expect(supervisionLead(report, 'en', 'UTC')).toBe('');
  report.sensors[0].data = null;
  expect(lead(1)).toContain(`${path}: unmeasured`);
  expect(supervisionLead(report, 'en', 'UTC')).toBe('');
});

it('reports a host crossing even when an independent metric is missing and does not make up a host action', () => {
  const report = digestFixture().digest!;
  const data = hostLoadSensor.schema.parse({ load5: 16, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  const thresholds = { 'host-load': [{ path: 'load5', above: 15 }, { path: 'cpuPercent', above: 95 }] };
  const context = { thresholds };
  Object.assign(report.sensors[0], { id: 'host-load', data, actNow: true, thresholds: [{ path: 'load5', value: 16, above: 15 }] });
  expect(supervisionLead(report, 'ru', 'UTC', context).split('\n')).toEqual([
    'host-load · load5=16 > 15.',
    'host-load · cpuPercent: не измерено. Решай сам по доступным данным.',
  ]);
  data.load5 = 4.18;
  report.sensors[0].thresholds = [];
  expect(supervisionLead(report, 'ru', 'UTC', context).split('\n')).toEqual([
    'host-load · load5=4.18. Действие не требуется.',
    'host-load · cpuPercent: не измерено. Решай сам по доступным данным.',
  ]);
  expect(supervisionLead(report, 'ru', 'UTC', { ...context, thresholds: { 'host-load': thresholds['host-load'].slice(0, 1) } }))
    .toBe('host-load · load5=4.18. Действие не требуется.');
});

it('prints failure evidence and advisory text without adding a decision owner', () => {
  const report = digestFixture().digest!;
  report.sensors[0] = { ...report.sensors[0], status: 'unavailable', data: null, actNow: null, thresholds: [],
    reason: ' Sensor source\n execution failed ' + 'x'.repeat(200) };
  const lead = supervisionLead(report, 'en', 'UTC');
  expect(lead).toContain(('Sensor source execution failed ' + 'x'.repeat(200)).slice(0, 160) + '. Decide using the available evidence.');
  report.teamAdvice = { desiredProductive: 2, hardLimit: 4, productive: null, waiting: null, unknown: null, workers: [], opportunity: null,
    advice: [{ role: 'sup', condition: 'uncertain-opportunity', kind: 'check-applicability', issues: [7],
      message: '#7: resource conflicts are unverified. Decide using the available evidence.' }] };
  expect(compactDigest(report, true, 'en', 'UTC').split(report.teamAdvice.advice[0].message)).toHaveLength(2);
  expect(supervisionLead({ ...report, teamAdvice: undefined, sensors: [] }, 'ru', 'UTC')).toContain('Наблюдения отсутствуют.');
  expect(supervisionLead({ ...report, teamAdvice: undefined, sensors: [] }, 'en', 'UTC')).toContain('No observations.');
  report.sensors[0].id = 'informational';
  expect(supervisionLead(report, 'en', 'UTC')).toBe(report.teamAdvice.advice[0].message);
  report.teamAdvice = { ...report.teamAdvice, advice: [], productive: 2 };
  expect(supervisionLead(report, 'en', 'UTC')).toBe('Team · No action required.');
  expect(supervisionLead(report, 'ru', 'UTC')).toBe('Команда · Действие не требуется.');
});

it('describes unavailable schedule receipts and empty capacity independently', () => {
  const { report, data } = quotaReport();
  data.products = []; data.status = 'unknown'; data.freshness = 'unknown'; data.reason = 'timeout';
  const health = scheduleHealth({ project: 'example', installationId: null, audience: [], available: false,
    revision: null, schedules: [] }, 0);
  report.sensors.push({ ...report.sensors[0], id: 'schedule-health', data: health });
  expect(supervisionLead(report, 'en', 'UTC')).toBe(
    'Quotas · unmeasured: timeout. Decide using the available evidence.\nScheduler state unmeasured. Decide using the available evidence.');
  data.reason = null;
  expect(supervisionLead(report, 'ru', 'UTC')).toContain('Квоты · не измерено. Решай сам');
});

it.each([true, false])('keeps one delivery count, scheduler failure reason and queue warning in the role digest (detailed=%s)', detailed => {
  const report = digestFixture().digest!, sensor = report.sensors[0];
  const failure = 'Scheduler receipt unavailable. Reconcile the scheduler binding.';
  report.sensors = [
    { ...sensor, id: 'schedule-health', status: 'unavailable', data: null, actNow: null, thresholds: [], reason: failure },
    { ...sensor, id: 'delivery-waste', data: { runsPerDelivery: 3, medianDecidedToMergedMs: 660_000 },
      thresholds: [{ path: 'runsPerDelivery', above: 2, value: 3 }], actNow: true },
    { ...sensor, id: 'thread-observation', data: { rosterComplete: true, subjects: [
      { subjectRole: 'CRD', queueWarning: 'Avoid additional routine relays.' },
    ] } },
  ];
  const text = compactDigest(report, detailed, 'en', 'UTC', { thresholds: {
    'schedule-health': [{ path: 'unknown', above: 0 }],
  } });
  expect(text.split(failure)).toHaveLength(2);
  expect(text).toContain('runsPerDelivery > 2');
  expect(text).not.toContain('runsPerDelivery=3');
  expect(text).toContain('runs/delivery 3');
  expect(text).toContain('decided→merged median 11m');
  expect(text).toContain('Avoid additional routine relays.');
});

it('renders healthy scheduler and delivery measurements once when below their thresholds', () => {
  const report = digestFixture().digest!, sensor = report.sensors[0];
  const health = scheduleHealth({ project: report.project, installationId: null, audience: [], available: true,
    revision: null, schedules: [] }, 0);
  report.sensors = [
    { ...sensor, id: 'schedule-health', data: { ...health, loop: { state: 'owned' } } },
    { ...sensor, id: 'delivery-waste', data: { runsPerDelivery: 1 } },
  ];
  const text = compactDigest(report, true, 'en', 'UTC', { thresholds: {
    'delivery-waste': [{ path: 'runsPerDelivery', above: 2 }], 'schedule-health': [{ path: 'unknown', above: 0 }],
  } });
  expect(text).toContain('i247 Scheduler running; 0 schedules enabled');
  expect(text).not.toContain('unknown=0');
  expect(text).toContain('runs/delivery 1');
  expect(text).not.toContain('runsPerDelivery=1');
});
