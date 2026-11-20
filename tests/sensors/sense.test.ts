import { configWithSensorThresholds } from '../fixtures/sensors/thresholds.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { expect, it, vi } from 'vitest';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { configuration } from '../fixtures/config-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as processes from '../../src/sensors/sensor-process.js';
import { mockSharedSensorWorker, scheduleInstallation } from '../fixtures/schedule-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { bindScheduleObservation, scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { registerBinding } from '../../src/config/state/bindings.js';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { readTelegramBody } from '../fixtures/notifications/telegram-request.js';

it('ports the existing observation owners and exposes schemas', async () => {
  const [capacity, board, conflicts] = await Promise.all([import('../../src/throttle/throttle-runtime.js'), import('../../src/board/board.js'), import('../../src/quality/conflict-hotspots.js')]);
  const config = configuration();
  const state = temporaryDirectory('sense-local-state-');
  config.state.directory = state.path;
  vi.spyOn(capacity, 'throttleCapacity').mockResolvedValue({ products: [] } as never);
  const boardSnapshot = { tasks: [{ labels: ['ready'], stage: 'implementation' }, { labels: [], stage: undefined }], actionable: [1], openPrs: 1 };
  vi.spyOn(board, 'projectBoard').mockReturnValue(boardSnapshot as never);
  vi.spyOn(conflicts, 'conflictHotspots').mockReturnValue({ since: '1d', files: [] });
  try {
    config.sensors = Object.fromEntries(['delivery-waste', 'flow', 'host-load', 'lead-time', 'ci-times', 'coordinator-turn-rate', 'message-load'].map(id => [id, sensorConfigSchema.parse({ enabled: false })]));
    vi.spyOn(processes, 'sensorProcess').mockImplementation(async (config, project, id) => (await sense(config, project, id)).sensors[0].data);
    const report = await sense(config, 'example');
    expect(report.sensors.filter(row => row.id !== 'local-findings').map(row => row.data)).toEqual([{ products: [] }, { tasks: 2, actionable: 1, openPrs: 1, stages: { implementation: 1, ci: 0, review: 0, delivery: 0 }, ready: 1, waiting: 0, backlog: 0, snapshot: boardSnapshot }, { since: '1d', files: [] }]);
    expect((report.sensors.find(row => row.id === 'board')!.data as { snapshot: unknown }).snapshot).toBe(boardSnapshot);
    expect(report.sensors.find(row => row.id === 'local-findings')).toMatchObject({ status: 'observed', data: { status: 'unknown', counts: null, top: [] } });
    expect(report.sensors.every(row => row.schema.type === 'object' && !row.actNow)).toBe(true);
    expect(capacity.throttleCapacity).toHaveBeenCalledWith(config, 'example');
    expect(conflicts.conflictHotspots).toHaveBeenCalledWith('1d', config.root);
    expect(renderSense(report)).toContain('board: open tasks=2; implementation=1 ci=0 review=0 delivery=0');
  } finally { vi.restoreAllMocks(); state.remove(); }
});

it('runs an argv command, signals numeric thresholds and filters enablement and audience', async () => {
  const config = configuration();
  const settings = sensorConfigSchema.parse({ command: [process.execPath, '-e', 'console.log(JSON.stringify({load:{turns:4,queued:["analysis","checks"]},nil:null,text:"5",cwd:process.cwd()}))'], audience: ['supervisor'],
    thresholds: [{ path: 'load.turns', above: 3 }, { path: 'load.turns', above: 4 }, { path: 'nil.x', above: 0 }, { path: 'missing', above: 0 }, { path: 'text', above: 0 }] });
  config.sensors = Object.fromEntries(['delivery-waste', 'flow', 'capacity', 'board', 'conflicts', 'lead-time', 'ci-times', 'coordinator-turn-rate', 'message-load'].map(id => [id, sensorConfigSchema.parse({ enabled: false })]));
  config.sensors.turns = settings;
  const report = await sense(config, 'example', 'turns', 'supervisor');
  expect(report.sensors).toHaveLength(1);
  expect(report.sensors[0]).toMatchObject({ id: 'turns', actNow: true, data: { cwd: config.root }, thresholds: [{ path: 'load.turns', above: 3, value: 4 }] });
  expect(renderSense(report)).toBe('turns: load.turns=4 load.queued=2 · act-now=yes\n');
  expect((await sense(config, 'example', 'turns', 'reviewer')).sensors).toEqual([]);
  expect((await sense(config, 'example', 'capacity')).sensors).toEqual([]);
  expect((await sense(config, 'example', 'turns')).sensors).toHaveLength(1);
});

it('refuses unknown selectors, absent command, malformed output and failed processes', async () => {
  const config = configuration();
  await expect(sense(config, 'missing')).rejects.toThrow('Unknown project');
  await expect(sense(config, 'example', 'startup-friction')).rejects.toThrow('Unknown sensor: startup-friction');
  config.sensors = { custom: sensorConfigSchema.parse({}) };
  await expect(sense(config, 'example', 'custom')).rejects.toThrow('requires a command');
  for (const script of ['console.log("bad")', 'console.log("[]")']) {
    config.sensors.custom = sensorConfigSchema.parse({ command: [process.execPath, '-e', script] });
    await expect(sense(config, 'example', 'custom')).rejects.toThrow();
  }
  config.sensors.custom = sensorConfigSchema.parse({ command: [process.execPath, '-e', 'process.exit(1)'] });
  expect((await sense(config, 'example', 'custom')).sensors[0])
    .toMatchObject({ status: 'unavailable', reason: 'Sensor source execution failed', data: null, actNow: null });
});

it('renders measured turn rates including zero and explains unavailable rates', async () => {
  const config = configuration();
  for (const turnsPerHour of [12.5, 0, null]) {
    const data = { turnsPerHour, reason: 'T3 timestamps unavailable' };
    config.sensors = { 'coordinator-turn-rate': sensorConfigSchema.parse({
      command: [process.execPath, '-e', `console.log(${JSON.stringify(JSON.stringify(data))})`],
    }) };
    expect(renderSense(await sense(config, 'example', 'coordinator-turn-rate'))).toBe(
      `coordinator-turn-rate: ${turnsPerHour === null ? 'unknown turns/h (T3 timestamps unavailable)' : `${turnsPerHour} turns/h`} · act-now=no\n`,
    );
  }
});

it('shows only crossed thresholds for explicitly configured sensors', async () => {
  const { sensorAlerts, renderSensorAlerts } = await import('../../src/sensors/sensor-alerts.js');
  const config = configuration();
  expect(await sensorAlerts(config, 'example')).toEqual([]);
  const command = [process.execPath, '-e', 'console.log("{\\"active\\":5}")'];
  config.sensors = {
    cold: sensorConfigSchema.parse({ command }),
    warm: sensorConfigSchema.parse({ command, thresholds: [{ path: 'active', above: 10 }] }),
    hot: sensorConfigSchema.parse({ command, thresholds: [{ path: 'active', above: 4 }] }),
  };
  const alerts = await sensorAlerts(config, 'example', 'supervisor');
  expect(alerts).toEqual([{ id: 'hot', data: { active: 5 }, thresholds: [{ path: 'active', above: 4, value: 5 }] }]);
  expect(renderSensorAlerts(alerts)).toBe('ACT NOW · hot: active=5 > 4 · {"active":5}\n');
});

it('collects independent sensors concurrently and preserves unknown results on deadlines or failures', async () => {
  const config = configuration();
  config.sensors = Object.fromEntries(['delivery-waste', 'flow', 'host-load', 'lead-time', 'ci-times', 'coordinator-turn-rate', 'message-load', 'local-findings'].map(id => [id, sensorConfigSchema.parse({ enabled: false })]));
  const read = vi.spyOn(processes, 'sensorProcess');
  let complete!: (value: unknown) => void;
  read.mockImplementation((_config, _project, id) => {
    if (id === 'capacity') return new Promise(resolve => { complete = resolve; });
    if (id === 'board') return Promise.reject(Object.assign(new Error('timeout'), { killed: true }));
    complete({ products: [], nested: { value: 2 }, empty: null, text: 'secret' });
    return Promise.reject('failed');
  });
  try {
    const report = await sense(config, 'example');
    expect(report.sensors.map(row => row.status)).toEqual(['observed', 'pending/slow', 'unavailable']);
    expect(report.sensors[1]).toMatchObject({ data: null, actNow: null });
    expect(renderSense(report)).toBe('capacity: GitHub REST unknown · GitHub GraphQL unknown · act-now=no\nboard: pending/slow (Observation exceeded its 10000 ms deadline) · act-now=unknown\nconflicts: unavailable (Sensor source returned no valid observation) · act-now=unknown\n');
    expect(renderSense(report, true)).toContain('board: pending/slow (Observation exceeded its 10000 ms deadline) · act-now=unknown');
    config.sensors = { empty: sensorConfigSchema.parse({ command: ['unused'] }) };
    read.mockRejectedValue(new Error('unavailable'));
    expect((await sense(config, 'example')).sensors[0].status).toBe('unavailable');
    read.mockResolvedValue({});
    expect(renderSense(await sense(config, 'example'))).toContain('empty: observed');
  } finally { vi.restoreAllMocks(); }
});

it('routes the same read-only schedule health through sense and the natural digest without worker noise or invented installation', async () => {
  mockSharedSensorWorker();
  const s = scheduleInstallation([{ id: 'external-return', source: 'Actual loan receipt', obligation: 'Return existing allocation' }]);
  const now = Date.parse('2026-11-17T17:00:00Z');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    s.config.scheduling = schedulingSchema.parse({ command: ['unused'], schedules: {
      wake: { backend: 't3', owner: 'coordinator', audience: ['supervisor'], timing: { kind: 'interval', intervalSeconds: 60 },
        contents: { kind: 'prompt', prompt: 'Observe existing obligations.' } },
    } });
    expect((await sense(s.config, s.config.id, 'schedule-health', 'supervisor')).sensors).toEqual([]);
    s.config.sensors = { 'schedule-health': readTrackedConfig('i247.yaml').sensors!['schedule-health'] };
    expect(s.config.sensors['schedule-health'].timeoutMs).toBe(30000);
    const before = s.store.read(), report = await sense(s.config, s.config.id, 'schedule-health', 'supervisor');
    expect(report.sensors[0]).toMatchObject({ status: 'observed', actNow: true, data: { healthy: false, unknown: 1, schedules: [{ status: 'missing' }] } });
    expect(report.sensors[0].data).toEqual(scheduleStatus(s.config, now));
    expect(renderSense(report)).toContain('wake [t3] missing: No actual scheduler receipt');
    expect(compactDigest(report)).toContain('wake [t3] missing: No actual scheduler receipt');
    expect(compactDigest(report)).not.toContain('bind explicitly');
    expect((await sense(s.config, s.config.id, 'schedule-health', 'implementer')).sensors).toEqual([]);
    expect(s.store.read()).toEqual(before);
    for (const role of ['coordinator', 'supervisor']) registerBinding(s.config, role, `${role}-actual`, 'Actual host thread readback');
    const declaration = s.config.scheduling.schedules.wake;
    bindScheduleObservation(s.config, { role: 'coordinator', sessionId: 'coordinator-actual' }, {
      installationId: s.store.read()!.installation.id, scheduleId: 'wake', backend: 't3', schedulerId: 'actual-host-task',
      source: 'Actual scheduled-task readback', observedAt: new Date(now).toISOString(), availability: 'observed', enabled: true,
      nextRunAt: new Date(now + 60000).toISOString(), ownerSession: 'coordinator-actual', recipients: { supervisor: 'supervisor-actual' },
      acceptedRevision: desiredRevision(s.config), timing: declaration.timing, contents: declaration.contents,
    }, now);
    const observed = await sense(s.config, s.config.id, 'schedule-health', 'coordinator');
    expect(observed.sensors[0]).toMatchObject({ actNow: false, data: { healthy: true, schedules: [{ status: 'active' }] } });
    expect(compactDigest(observed)).toContain('wake [t3] active: Fresh backend observation');
    expect(s.store.read()!.pending).toEqual(before!.pending);
  } finally { clock.mockRestore(); }
});


it('renders the direct automatic host signal only when its configured load threshold is crossed', async () => {
  const config = configWithSensorThresholds('host-load', { load5: 15 });
  const read = vi.spyOn(builtinSensors['host-load'], 'read').mockReturnValue({ load5: 16, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
  try {
    const crossed = await sense(config, 'example', 'host-load');
    expect(crossed.sensors[0]).toMatchObject({ actNow: true, thresholds: [{ path: 'load5', above: 15, value: 16 }] });
    expect(renderSense(crossed, true)).toBe('Host: configured threshold crossed.\n');
    read.mockReturnValue({ load5: 5.5, cpus: 8, cpuPercent: null, cpuIntervalMs: null });
    const below = await sense(config, 'example', 'host-load');
    expect(below.sensors[0]).toMatchObject({ actNow: false, thresholds: [] });
    expect(renderSense(below, true)).toBe('');
  } finally { read.mockRestore(); }
});

it('includes delivery waste and message load from the tracked owner schedule in the Telegram payload', async () => {
  const { config } = scheduleInstallation();
  const tracked = readTrackedConfig('i247.yaml');
  config.sensors = tracked.sensors;
  config.scheduling = { ...tracked.scheduling!, schedules: { 'owner-digest': tracked.scheduling!.schedules['owner-digest'] } };
  config.notifications = { channels: { owner: { driver: 'telegram', events: ['schedule-digest'], timezone: 'UTC',
    tokenEnv: 'I247_TEST_DIGEST_TOKEN', chatIdEnv: 'I247_TEST_DIGEST_CHAT' } } };
  const readings: Record<string, unknown> = {
    'delivery-waste': { runsPerDelivery: 1 },
    'message-load': { inbound: 7, byIntent: { act: 2 }, noIntent: 0, duplicateFyi: 0, perHour: null },
  };
  const acquire = vi.spyOn(processes, 'sensorProcess').mockImplementation(async (_config, _project, id) => {
    if (Object.hasOwn(readings, id)) return readings[id];
    throw new processes.SensorAcquisitionFailure({ status: 'unavailable', reason: 'Controlled source unavailable' });
  });
  const http = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ok: true }));
  vi.stubEnv('I247_TEST_DIGEST_TOKEN', 'fixture-token');
  vi.stubEnv('I247_TEST_DIGEST_CHAT', 'fixture-chat');
  try {
    const report = await runSchedules(config, config.id, false, { now: () => Date.parse('2026-11-19T06:10:00Z') });
    expect(report.messages.map(({ role, status }) => [role, status])).toEqual([['owner', 'sent']]);
    expect(http).toHaveBeenCalledOnce();
    const { text, parse_mode } = readTelegramBody(http.mock.calls[0][1]);
    expect(parse_mode).toBe('HTML');
    expect(text).toContain('<b>Поставки</b>\nПопытки CI на поставку: 1 · Повторы при смене базы: неизвестно');
    expect(text).toContain('<b>Сообщения CRD</b>\nВходящие: 7 · Без распознанного типа: 0 · Повторные fyi: 0');
  } finally {
    acquire.mockRestore();
    http.mockRestore();
    vi.unstubAllEnvs();
  }
});
