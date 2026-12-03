import { assert, expect, it, vi } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { execFileSync } from 'node:child_process';
import { bodyTime } from '../fixtures/github-fixture.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import * as senseSource from '../../src/sensors/sense.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { boardSensor } from '../../src/sensors/board-summary.js';
import * as githubGraphql from '../../src/github/github-graphql.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import { throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';

function capacityObservation(now: number, remaining: number, resetSeconds: number) {
  const snapshot = throttleSnapshot(remaining);
  snapshot.observed_at = new Date(now).toISOString();
  snapshot.products[0].quota.observed_at = snapshot.observed_at;
  snapshot.products[0].quota.pools[0].windows[0].resets_at = new Date(now + resetSeconds * 1000).toISOString();
  return snapshot;
}

function expectSupEvent(messages: DigestMessage[], count: number, proof: string, absent: string) {
  expect(messages).toHaveLength(count);
  const message = messages[count - 1];
  expect(message.message).toContain(proof);
  expect(message.message).not.toContain(absent);
  return message;
}

it('prepares due acquisitions once and delivers explicitly selected stalled/quota/host facts to SUP without changing quiet memory', async () => {
  const { config, directory } = scheduleFixture('changed');
  mockSharedSensorWorker();
  const factory = readTrackedConfig('i247.yaml'), now = Date.parse(bodyTime) + 3 * 3600000;
  vi.useFakeTimers().setSystemTime(now);
  config.sensors = factory.sensors; config.scheduling = factory.scheduling;
  config.tasks.stall = factory.tasks.stall; boardState.config.tasks.stall = factory.tasks.stall;
  config.scheduling!.threads = { supervisor: 'sup-controlled', coordinator: 'crd-controlled' };
  const selected = config.scheduling!.schedules['sup-feed'].contents;
  assert(selected.kind === 'sensors'); selected.sensors.push('board');
  config.roles.supervisor.alias = 'sup'; config.roles.coordinator.alias = 'crd';
  config.notifications = { channels: { owner: { driver: 'telegram', events: ['schedule-digest'], timezone: 'Europe/Moscow', tokenEnv: 'UNUSED', chatIdEnv: 'UNUSED' } } };
  boardState.issues = [issue(7, owned(7))];
  const capacity = capacityObservation(now, 0, 3600);
  const calls: string[] = [], sent: DigestMessage[] = [], readBoard = boardSensor.read;
  const board = vi.spyOn(builtinSensors.board, 'read').mockImplementation(() => { calls.push('board'); return readBoard(boardState.config, 'example'); });
  vi.spyOn(builtinSensors.capacity, 'read').mockImplementation(async () => { calls.push('capacity'); return capacity; });
  vi.spyOn(builtinSensors['host-load'], 'read').mockImplementation(() => { calls.push('host'); return { cpus: 8, load5: 16, cpuPercent: 93, cpuIntervalMs: 1000 }; });
  vi.spyOn(builtinSensors['thread-observation'], 'read').mockImplementation(() => { calls.push('threads'); return { subjects: [], audience: ['supervisor', 'coordinator'], status: 'unknown' } as never; });
  vi.spyOn(builtinSensors['schedule-health'], 'read').mockImplementation(() => { calls.push('health'); return { schedules: [], actNow: false, unknown: 0, actionable: 0, healthy: true, available: true, project: 'example', installationId: 'controlled', audience: ['supervisor'], desiredRevision: 'controlled', hint: 'Controlled empty health', loop: { state: 'inactive' } }; });
  vi.spyOn(builtinSensors.flow, 'read').mockImplementation(() => { calls.push('flow'); return { waitingMinutes: 20, greenWaiting: 0, greenPrs: [], deliveringPrs: [], decidedWaiting: 0, decidedPrs: [], readyWaiting: 0, freeSlots: null, idleRunners: 2, runners: 2 }; });
  vi.spyOn(builtinSensors['delivery-waste'], 'read').mockImplementation(() => { calls.push('delivery-waste'); return { runsPerDelivery: 1 } as never; });
  try {
    const pass = (time: number) => runSchedules(config, 'example', false, { now: () => time, driver: { send(message) { expect(calls).toContain('board'); sent.push(message); } } });
    await pass(now);
    expect(calls.toSorted()).toEqual(['board', 'capacity', 'delivery-waste', 'flow', 'health', 'host']);
    const quota = sent.find(message => message.role === 'supervisor' && message.message.includes(' · sup-feed\n'))!;
    expect(quota.message).not.toMatch(/адресат:|перепроверить/);
    expect(quota.message).toContain('load5=16 > 15');
    expect(quota.message).toContain('#7');
    expect(quota.message).not.toContain('работа заблокирована');
    expect(quota.digest!.sensors.map(sensor => sensor.id)).toContain('board');
    const owner = sent.find(message => message.role === 'owner')!;
    expect(owner.threadId).toBe('owner'); expect(owner.activeWorkers).toBeNull();
    expect(humanDigest(owner, 'ru', 'Europe/Moscow')).toContain('Воркеры');
    expect(humanDigest(owner, 'ru', 'Europe/Moscow')).not.toMatch(/адресат:|Доказательство:|Требуется действие/);
    const count = sent.length; calls.length = 0;
    await pass(now + 1000); expect(calls).toEqual([]); expect(sent).toHaveLength(count);
    await pass(now + 900000); expect(sent).toHaveLength(count); expect(board).toHaveBeenCalledTimes(2);
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); directory.remove(); }
});


function malformedCapacity(config: ReturnType<typeof scheduleFixture>['config']) {
  const execute = vi.mocked(execFileSync), original = execute.getMockImplementation()!;
  const marker = 'controlled-capacity-invalid-json';
  config.sensors!.capacity.command = [process.execPath, marker];
  execute.mockImplementation((command, args, options) => args?.[0] === marker ? 'bad' : original(command, args, options));
  return () => execute.mockImplementation(original);
}

function staggeredFixture() {
  const { config, directory } = scheduleFixture('changed');
  mockSharedSensorWorker();
  const now = Date.parse(bodyTime) + 3 * 3600000;
  vi.useFakeTimers().setSystemTime(now);
  const policy = readTrackedConfig('i247.yaml').tasks.stall;
  config.roles.supervisor.language = 'en';
  config.tasks.stall = policy; boardState.config.tasks.stall = policy;
  config.sensors = { capacity: sensorConfigSchema.parse({}), board: sensorConfigSchema.parse({}) };
  const timing = { kind: 'interval', intervalSeconds: 900 };
  config.scheduling = schedulingSchema.parse({ command: ['unused'], threads: {
    supervisor: 'sup-controlled', coordinator: 'crd-controlled', owner: 'owner-controlled' }, schedules: {
    quotas: { backend: 'i247', owner: 'coordinator', audience: ['supervisor', 'coordinator'], timing,
      contents: { kind: 'sensors', sensors: ['capacity'], condition: 'changed' } },
    owner: { backend: 'i247', owner: 'coordinator', audience: ['owner'], timing: { ...timing, intervalSeconds: 901 },
      contents: { kind: 'sensors', sensors: ['board'], condition: 'changed' } },
  } });
  boardState.issues = [issue(7, owned(7))];
  const quota = capacityObservation(now, 50, 7200);
  const readBoard = boardSensor.read, sent: DigestMessage[] = [];
  const board = vi.spyOn(builtinSensors.board, 'read').mockImplementation(() => readBoard(boardState.config, 'example'));
  const capacity = vi.spyOn(builtinSensors.capacity, 'read').mockResolvedValue(quota);
  let failCoordinator = true;
  const driver = { send(message: DigestMessage) {
    if (message.role === 'coordinator' && failCoordinator) { failCoordinator = false; throw new Error('Controlled uncertain delivery'); }
    sent.push(structuredClone(message));
  } };
  const pass = (seconds: number) => { vi.setSystemTime(now + seconds * 1000); return runSchedules(config, 'example', false, { driver, now: () => now + seconds * 1000 }); };
  const sup = () => sent.filter(message => message.role === 'supervisor');
  const receipt = (role: string, declaration: string, thread: string) => scheduleStore(config.root).read()[JSON.stringify([declaration, role, thread])];
  return { config, directory, now, board, capacity, quota, pass, sup, receipt, sent };
}

it('keeps independent declarations quiet or sending from their own inputs and receipts despite foreign failures and cadence', async () => {
  const { config, directory, now, board, capacity, quota, pass, sup, receipt, sent } = staggeredFixture();
  try {
    await expect(pass(0)).rejects.toThrow('outcome unknown');
    expect(sent.map(message => message.role)).toEqual(['supervisor', 'owner']);
    expect(sup()[0].message).toContain('Board: No new data.');
    expect(sup()[0].message).not.toContain('#7');
    const initial = receipt('supervisor', 'quotas', 'sup-controlled');
    await pass(1);
    expect(board).toHaveBeenCalledTimes(1);
    await pass(900);
    expect(board).toHaveBeenCalledTimes(1);
    expect(sup()).toHaveLength(1);
    expect(receipt('supervisor', 'quotas', 'sup-controlled')).toMatchObject({ at: now + 900000, data: initial.data, failed: false });
    expect(receipt('owner', 'owner', 'owner-controlled').at).toBe(now);
    await pass(901);
    Object.assign(quota.products[0].quota.pools[0].windows[0], { remaining_percent: 0, used_percent: 100, state: 'exhausted' });
    quota.products[0].quota.ordinary_usage_allowed = false;
    await pass(1800);
    expect(board).toHaveBeenCalledTimes(2);
    const limited = expectSupEvent(sup(), 2, 'source disallows ordinary usage', '#7');
    expect(limited.digest!.sensors.map(sensor => sensor.id)).not.toContain('board');
    boardState.issues = [issue(8, owned(8))];
    await pass(1802); await pass(2703);
    expect(board).toHaveBeenCalledTimes(4); expect(capacity).toHaveBeenCalledTimes(4);
    expect(sup()).toHaveLength(2);
    const actualSense = senseSource.sense;
    const template = sent.filter(message => message.role === 'owner').at(-1)!.digest!;
    const unknown = vi.spyOn(senseSource, 'sense').mockImplementation((...args) => args[2] === 'board'
      ? Promise.resolve({ ...template, observedAt: new Date().toISOString(), teamAdvice: undefined,
        sensors: template.sensors.map(sensor => ({ ...sensor, status: 'unavailable', reason: 'Sensor source execution failed',
          data: null, actNow: null, thresholds: [] })) })
      : actualSense(...args));
    await pass(3604);
    expect(sup()).toHaveLength(2);
    expect(sent.at(-1)!.message).toContain('board: unavailable');
    unknown.mockRestore(); boardState.issues = [issue(9, owned(9))];
    const restore = malformedCapacity(config);
    try {
      await expect(pass(4505)).rejects.toThrow(SyntaxError);
      expect(sent.at(-1)!.role).toBe('owner'); expect(sent.at(-1)!.message).toContain('#9');
      expect(receipt('owner', 'owner', 'owner-controlled')).toMatchObject({ at: now + 4505000, failed: false });
    } finally { restore(); }
  } finally { vi.restoreAllMocks(); vi.useRealTimers(); directory.remove(); }
});

it('notifies SUP when the unapproved READY issue list changes, including at the same count', async () => {
  const { config, directory } = scheduleFixture('changed');
  mockSharedSensorWorker();
  config.sensors = { 'ready-intake': sensorConfigSchema.parse({ audience: ['supervisor'] }) };
  const declaration = config.scheduling!.schedules.quota;
  assert(declaration.contents.kind === 'sensors');
  declaration.audience = ['supervisor'];
  declaration.contents.sensors = ['ready-intake'];
  boardState.config.githubReadiness!.trustedApprovers = ['trusted'];
  const request = githubGraphql.githubGraphqlRequest;
  const approved = issue(12);
  const history = vi.spyOn(githubGraphql, 'githubGraphqlRequest').mockImplementation((query, variables) => {
    if (!query.includes('timelineItems')) return request(query, variables);
    if (variables.issue === 7) throw new Error('Label history unavailable');
    return { repository: { issue: { body: variables.issue === 12 ? approved.body : issue(Number(variables.issue)).body,
      state: 'OPEN', lastEditedAt: null, timelineItems: {
        nodes: [{ __typename: 'LabeledEvent', createdAt: bodyTime, label: { name: 'ready' },
          actor: { login: variables.issue === 12 ? 'trusted' : 'external' } }],
        pageInfo: { hasPreviousPage: false, startCursor: null },
      } } } };
  });
  const read = builtinSensors['ready-intake'].read;
  const observation = vi.spyOn(builtinSensors['ready-intake'], 'read')
    .mockImplementation(() => read(boardState.config, 'example'));
  const sent: DigestMessage[] = [];
  const start = Date.parse(bodyTime);
  const pass = (offset: number) => runSchedules(config, 'example', false, {
    now: () => start + offset, driver: { send(message) { sent.push(message); } },
  });
  try {
    boardState.issues = [issue(10), issue(7), issue(8, owned(8)), approved, { ...issue(13, null, null), labels: [{ name: 'waiting' }] }];
    await pass(0);
    expect(sent.map(message => message.role)).toEqual(['supervisor']);
    expect(sent[0].message).toContain('READY without trusted approval: #7, #10');
    await pass(10000);
    expect(sent).toHaveLength(1);
    boardState.issues = [issue(10), issue(9), approved];
    await pass(20000);
    expect(sent[1].message).toContain('READY without trusted approval: #9, #10');
    boardState.issues = [approved];
    await pass(30000);
    expect(sent[2].message).toContain('READY without trusted approval: none');
    delete boardState.config.githubReadiness!.trustedApprovers;
    await pass(40000);
    expect(sent).toHaveLength(3);
  } finally {
    history.mockRestore();
    observation.mockRestore();
    directory.remove();
  }
});
