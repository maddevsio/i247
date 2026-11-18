import { expect, it } from 'vitest';
import { hostLoadSensor } from '../../src/sensors/host-load.js';
import { scheduleHealth } from '../../src/schedules/schedule-health.js';
import { supervisionLead } from '../../src/notifications/supervision-digest.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { digestFixture } from '../fixtures/digest-fixture.js';
import { creditPolicy } from '../fixtures/notifications/quota-policy.js';
import type { CapacitySnapshot } from '../../src/capacity/capacity-schema.js';

const context = { recipient: 'sup', assignmentActors: ['crd'] };
function quotaReport() {
  const report = digestFixture().digest!;
  const data = report.sensors[0].data as CapacitySnapshot & { throttling?: Record<string, ReturnType<typeof creditPolicy>> };
  data.github = null;
  data.products[0].quota.ordinary_usage_allowed = false;
  Object.assign(data.products[0].quota.pools[0].windows[0], { remaining_percent: 0, used_percent: 100, state: 'exhausted' });
  return { report, data };
}

it('leads SUP with bounded quota applicability checks and proof without asserting blocked assignments or paid availability', () => {
  const { report, data } = quotaReport();
  data.products[0].quota.pools[0].credits = { has_credits: true, balance: 125.5, unlimited: false };
  const before = structuredClone(report), text = compactDigest(report, true, 'ru', 'Europe/Moscow', context);
  expect(text).toMatch(/^sup: проверить применимость ограничения codex к ближайшему назначению; адресат: crd\./);
  expect(text).toContain('влияние на назначения не установлено');
  expect(text).toContain('Доказательство: codex: 5h: осталось 0%');
  expect(text).not.toMatch(/работа заблокирована|за кредиты разрешено/);
  expect(report).toEqual(before);
  expect(compactDigest(report)).not.toContain('Proof:');
  data.throttling = { [report.project]: creditPolicy() };
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('no manual quota intervention required');
  data.throttling[report.project].mode = 'stop';
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('assignment impact is unverified');
});

it('uses actual configured host threshold crossings and existing stalled signals without inventing a CPU threshold', () => {
  const report = digestFixture().digest!, template = report.sensors[0];
  report.sensors = [{ ...template, id: 'host-load', data: { load5: 4.7, cpuPercent: 93, cpus: 8 }, actNow: false }];
  expect(supervisionLead(report, 'en')).toContain('no intervention required by the received signals');
  report.sensors[0].actNow = true;
  expect(supervisionLead(report, 'en')).toContain('verify the observations');
  report.sensors[0].thresholds = [{ path: 'load5', value: 16, above: 15 }];
  const lead = supervisionLead(report, 'ru', 'UTC', context);
  expect(lead).toContain('запросить точечную проверку');
  expect(lead).toContain('load5=16 > 15');
  report.sensors.push({ ...template, id: 'board', data: { tasks: 1, actionable: 1, openPrs: 0, stages: {}, ready: 0, waiting: 0, backlog: 0,
    snapshot: { tasks: [{ issue: 7, stalled: { line: '⚠ stalled: total age 2h — triage' } }] } } });
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('next verifiable result for #7');
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('#7: ⚠ stalled: total age 2h');
  expect(compactDigest(report, true, 'ru', 'UTC', context)).not.toContain('Host: configured threshold crossed');
});

it('keeps unknown observations uncertain and uses only already-routed team advice', () => {
  const report = digestFixture().digest!;
  report.sensors[0] = { ...report.sensors[0], status: 'unavailable', data: null, actNow: null, thresholds: [],
    reason: ' Sensor source\n execution failed ' + 'x'.repeat(200) };
  const lead = supervisionLead(report, 'en', 'UTC', context);
  expect(lead).toContain('verify the observations');
  expect(lead).toContain('reason=' + ('Sensor source execution failed ' + 'x'.repeat(200)).slice(0, 160) + ';');
  expect(supervisionLead(report, 'ru', 'UTC')).toContain('влияние на работу не подтверждено');
  report.teamAdvice = { desiredProductive: 2, hardLimit: 4, productive: null, waiting: null, unknown: null, workers: [], opportunity: null,
    advice: [{ role: 'sup', condition: 'uncertain-opportunity', kind: 'check-applicability', issues: [7], message: 'Check dependencies for #7.' }] };
  expect(compactDigest(report, true, 'en', 'UTC', context).split('Check dependencies for #7.')).toHaveLength(2);
  report.teamAdvice.advice[0].issues = [];
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('Proof: team evaluation');
  expect(supervisionLead(report, 'ru', 'UTC', context)).toContain('Доказательство: оценка команды');
  expect(supervisionLead({ ...report, teamAdvice: undefined, sensors: [] }, 'ru', 'UTC')).toContain('наблюдения отсутствуют');
  expect(supervisionLead({ ...report, teamAdvice: undefined, sensors: [] }, 'en', 'UTC')).toContain('no observations');
});

it('keeps an observed ordinary-use prohibition explicit when its window details are absent', () => {
  const { report, data } = quotaReport();
  data.products[0].quota.pools = [];
  expect(supervisionLead(report, 'ru', 'UTC', context)).toContain('обычная работа запрещена источником');
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('source disallows ordinary usage');
});

it('identifies the exhausted OpenCode weekly window after a nonblocking short window, as in the observed installed receipt', () => {
  const { report, data } = quotaReport();
  const product = data.products[0], window = product.quota.pools[0].windows[0];
  product.product = 'opencode'; product.quota.ordinary_usage_allowed = null;
  product.quota.pools[0].windows = [
    { ...window, window_minutes: 300, remaining_percent: 79, used_percent: 21, state: 'open' },
    { ...window, window_minutes: 10080, resets_at: '2026-11-23T00:00:00Z' },
  ];
  const lead = supervisionLead(report, 'ru', 'Europe/Moscow', context);
  expect(lead).toContain('Доказательство: opencode: 7d: осталось 0% · сброс 23.11 03:00 GMT+3');
  expect(lead).not.toContain('осталось 79%');
  expect(lead).toContain('влияние на назначения не установлено');
});

it('turns embedded missing quota/partial team evidence and empty input into bounded checks, never an all-clear or blocked assignment', () => {
  const { report, data } = quotaReport();
  data.status = 'unknown'; data.freshness = 'unknown'; data.products = [];
  const template = report.sensors[0];
  report.sensors.push({ ...template, id: 'thread-observation', data: { status: 'partial', reason: 'context source missing', subjects: [] }, actNow: null });
  const before = structuredClone(report);
  const lead = supervisionLead(report, 'en', 'UTC', context);
  expect(lead).toContain('verify the observations with crd before deciding');
  expect(lead).toContain('source=unknown; freshness=unknown');
  expect(lead).toContain('thread-observation: status=observed; source=partial; reason=context source missing; act-now=unknown');
  expect(lead).not.toMatch(/no intervention required|work is blocked|paid continuation permitted|workers=0/);
  expect(report).toEqual(before);
  report.sensors = report.sensors.slice(1);
  expect(supervisionLead(report, 'ru', 'UTC', context)).toContain('перепроверить наблюдения');
  report.sensors = [];
  expect(supervisionLead(report, 'en', 'UTC', context)).toMatch(/verify the observations[\s\S]*Proof: no observations/);
});

it('keeps last-known provider data explicitly unverified and checks before selection rather than declaring work blocked', () => {
  const { report, data } = quotaReport();
  const quota = data.products[0].quota;
  quota.status = 'unknown'; quota.freshness = 'last_known'; quota.reason = 'token_expired';
  const lead = supervisionLead(report, 'ru', 'UTC', context);
  expect(lead).toContain('перед выбором codex перепроверить наблюдение квоты; адресат: crd');
  expect(lead).toContain('status=unknown; freshness=last_known; snapshot=fresh; token_expired');
  expect(lead).not.toMatch(/работа заблокирована|за кредиты разрешено/);
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('before selecting it');
});

it('checks stale cached evidence and explicitly unavailable health instead of inferring readiness', () => {
  const { report, data } = quotaReport();
  data.products = []; data.status = 'available'; data.freshness = 'stale';
  expect(supervisionLead(report, 'en', 'UTC', context)).toContain('freshness=stale');
  expect(supervisionLead(report, 'en', 'UTC', context)).not.toContain('no intervention required');
  const health = scheduleHealth({ project: 'example', installationId: null, audience: [], available: false,
    revision: null, schedules: [] }, 0);
  report.sensors = [{ ...report.sensors[0], id: 'schedule-health', data: health, actNow: false }];
  expect(supervisionLead(report, 'en', 'UTC', context)).toMatch(/verify the observations[\s\S]*available=false/);
});


it('checks unreadable host load evidence while keeping known below-threshold load observational', () => {
  const report = digestFixture().digest!, template = report.sensors[0];
  const data = hostLoadSensor.schema.parse({ load5: null, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  report.sensors = [{ ...template, id: 'host-load', data, actNow: false, thresholds: [] }];
  const before = structuredClone(report);
  const unknown = compactDigest(report, true, 'en', 'UTC', context);
  expect(unknown).toContain('verify the observations with crd before deciding');
  expect(unknown).toContain('load5=unknown; cpuPercent=unknown');
  expect(unknown).not.toContain('no intervention required');
  expect(report).toEqual(before);
  data.load5 = 5.5;
  const known = supervisionLead(report, 'en', 'UTC', context);
  expect(known).toContain('no intervention required by the received signals');
  expect(known).toContain('load5=5.5; cpuPercent=unknown');
  expect(known).not.toContain('verify the observations');
});
