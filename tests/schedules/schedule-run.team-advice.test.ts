import { expect, it, vi } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { mockSharedSensorWorker } from '../fixtures/schedule-fixture.js';
import { throttleNow, throttlePolicy, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { projectBoard } from '../../src/board/board.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { mkdirSync } from 'node:fs';
import { coreStore } from '../../src/config/state/core-store.js';
import { registerBinding, sessionBindingKey } from '../../src/config/state/bindings.js';
import { execFileSync } from 'node:child_process';

function setup() {
  mockSharedSensorWorker();
  const directory = temporaryDirectory('scheduled-team-advice-');
  const config = boardState.config;
  config.root = directory.path + '/project';
  mkdirSync(config.root);
  config.state.directory = directory.path + '/managed';
  config.sensors = { capacity: sensorConfigSchema.parse({}), board: sensorConfigSchema.parse({}) };
  const declaration = { backend: 'i247', owner: 'coordinator', timing: { kind: 'interval', intervalSeconds: 10 },
    audience: ['supervisor', 'coordinator'], contents: { kind: 'sensors', sensors: ['capacity', 'board'], condition: 'changed' } };
  config.scheduling = schedulingSchema.parse({ command: ['unused-t3'], threads: { supervisor: 'thread-s', coordinator: 'thread-c' },
    schedules: { first: declaration, second: declaration } });
  boardState.issues = [issue(1), issue(2)];
  const capacity = vi.spyOn(builtinSensors.capacity, 'read').mockResolvedValue(throttleSnapshot(80));
  const enable = () => {
    config.sensors!.board = sensorConfigSchema.parse({ teamAdvice: { desiredProductive: 2, workerRoles: ['implementer'], routes: [
      { condition: 'uncertain-opportunity', advice: 'check-applicability', recipients: ['coordinator'] },
    ] } });
  };
  return { config, directory, capacity, enable, close: () => { capacity.mockRestore(); directory.remove(); } };
}

function observedWorker(s: ReturnType<typeof setup>) {
  vi.useFakeTimers().setSystemTime(throttleNow);
  const state = owned(10);
  state.assignment!.sessionId = 'actual-worker';
  state.binding!.threadId = 'actual-worker'; state.binding!.link = 't3-thread://thread/actual-worker';
  state.execution = { assignmentId: state.assignment!.id, workCycle: 1, input: 'Task', output: 'Evaluator', resources: ['evaluator.ts'],
    startedAt: new Date(throttleNow).toISOString(), progressedAt: new Date(throttleNow).toISOString(), checkpointDue: null,
    progress: 'Implemented evaluation', wait: null, next: 'Validate owning behavior' };
  boardState.issues.push(issue(10, state));
  const store = coreStore(s.config);
  store.initialize(); store.update((core, save) => { core!.recovery.hold = false; save(core!); });
  registerBinding(s.config, 'coordinator', 'thread-c', 'Controlled parent receipt');
  registerBinding(s.config, 'supervisor', 'thread-s', 'Controlled recipient receipt');
  registerBinding(s.config, sessionBindingKey('implementer', 'actual-worker', '10'), 'actual-worker', 'Controlled host task receipt',
    { kind: 'delegate', role: 'implementer', parentRole: 'coordinator', parentThreadId: 'thread-c', task: '10' });
  s.config.roles.watcher = { ...s.config.roles.supervisor };
  s.config.topology.actors = { ...s.config.topology.actors, watcher: { placement: 'standalone' } };
  s.config.sensors!['thread-observation'] = sensorConfigSchema.parse({ audience: ['supervisor', 'coordinator'],
    threadObservation: { workerRoles: ['implementer'], freshnessMs: 300000 } });
  s.config.scheduling!.command = [process.execPath, 'metadata-fixture'];
  for (const declaration of Object.values(s.config.scheduling!.schedules)) {
    if (declaration.contents.kind === 'sensors') declaration.contents.sensors.push('thread-observation');
  }
  const execute = vi.mocked(execFileSync), original = execute.getMockImplementation()!;
  const metadata = vi.fn((threadId: string) => JSON.stringify({ thread: { threadId, activeRunId: threadId === 'actual-worker' ? 'run-10' : null,
    status: 'running', pendingRequestCount: 0, blockedOnThreadWait: false, pendingBackgroundTasks: [] } }));
  execute.mockImplementation((command, args, options) => args?.[0] === 'metadata-fixture' ? metadata(String(args[3])) : original(command, args, options));
  return { metadata, restore: () => { execute.mockImplementation(original); vi.useRealTimers(); } };
}

it('reuses one real bulk board/capacity acquisition across audiences and declarations with zero extra GitHub calls for advice', async () => {
  const s = setup();
  const send = vi.fn();
  const pass = () => runSchedules(s.config, s.config.id, true, { driver: { send }, now: () => throttleNow });
  try {
    projectBoard(s.config, s.config.id, throttleNow);
    const singleBoardBudget = [...boardState.calls];
    boardState.calls = [];
    expect((await pass()).messages).toHaveLength(4);
    expect(boardState.calls).toEqual(singleBoardBudget);
    expect(s.capacity).toHaveBeenCalledTimes(1);
    s.enable();
    boardState.calls = [];
    const enabled = await pass();
    expect(boardState.calls).toEqual(singleBoardBudget);
    expect(s.capacity).toHaveBeenCalledTimes(2);
    expect(enabled.messages).toHaveLength(4);
    expect(enabled.messages.every(message => message.message.includes('Team: productive=0 waiting=0 unknown=0'))).toBe(true);
    expect(enabled.messages.every(message => message.message.split('Team:').length === 2)).toBe(true);
    expect(enabled.messages.filter(message => message.message.includes('#1:') && message.message.includes('#2:') && message.message.includes('Decide using the available evidence.'))).toHaveLength(2);
    expect(enabled.messages.every(message => !message.message.includes('Assign #'))).toBe(true);
    expect(send).not.toHaveBeenCalled();
  } finally { s.close(); }
});

it('uses current canonical blocked slices only for named work, and re-enables advice after observed ownership changes', async () => {
  const s = setup();
  s.enable();
  const parent = owned(10, 1);
  parent.progress!.slices = [{ issue: 1, phase: 'blocked', reason: 'Shared resource A held', next: 'Release resource A', trigger: 'Resource A release' }];
  parent.execution = { assignmentId: parent.assignment!.id, workCycle: 1, input: 'Parent', output: 'Stable contract', resources: ['resource-A'],
    startedAt: parent.assignment!.at, progressedAt: null, checkpointDue: null, wait: 'Contract handoff', next: 'Release resource A', progress: null };
  boardState.issues.push(issue(10, parent));
  const send = vi.fn<(message: DigestMessage) => Promise<void>>().mockResolvedValue();
  const pass = (offset: number) => runSchedules(s.config, s.config.id, false, { driver: { send }, now: () => throttleNow + offset });
  const advised = () => send.mock.calls.flatMap(([message]) => message.digest?.teamAdvice?.advice ?? []).flatMap(advice => advice.issues);
  try {
    await pass(0);
    expect(advised()).toEqual([2, 2]);
    send.mockClear();
    parent.progress!.slices.push({ issue: 2, phase: 'blocked', reason: 'Shared resource A held', next: 'Release resource A', trigger: 'Resource A release' });
    parent.progress!.at = new Date(throttleNow + 10000).toISOString();
    boardState.issues[2] = issue(10, parent);
    expect((await pass(10000)).messages).toEqual([]);
    boardState.issues.push(issue(3));
    await pass(20000);
    expect(advised()).toEqual([3, 3]);
    send.mockClear();
    parent.execution.resources = ['resource-B'];
    boardState.issues[2] = issue(10, parent);
    await pass(30000);
    expect(advised()).toEqual([1, 2, 3, 1, 2, 3]);
  } finally { s.close(); }
});

it('escalates a verified opportunity independently per declaration and retries only the failed receipt', async () => {
  const s = setup();
  s.enable();
  s.config.capacity.throttle = throttlePolicy();
  s.config.roles.implementer.candidates = ['default'];
  s.config.sensors!.board.teamAdvice!.routes.push(
    { condition: 'confirmed-opportunity', advice: 'action-or-reason', enabled: true, recipients: ['coordinator'] },
    { condition: 'persistent-unhandled-opportunity', advice: 'escalate-unhandled', enabled: true, recipients: ['supervisor'] });
  s.capacity.mockResolvedValue({ ...throttleSnapshot(80), throttling: { example: { mode: 'normal', maxImplementers: null, reasons: [], unknown: [] } } });
  const store = coreStore(s.config);
  store.initialize(); store.update((state, save) => { state!.recovery.hold = false; save(state!); });
  const read = builtinSensors.board.read;
  // Controlled known-resource projection for boundary behavior; ordinary unassigned production facts remain unknown.
  const supplied = vi.spyOn(builtinSensors.board, 'read').mockImplementation((config, project) => {
    const data = read(config, project);
    for (const row of data.snapshot!.tasks) row.facts.advisory.conflicts = { state: 'no', reason: 'resources_disjoint', references: [], next: 'Clear', matches: [] };
    return data;
  });
  const send = vi.fn<(message: DigestMessage) => Promise<void>>().mockResolvedValue();
  const pass = (offset: number) => runSchedules(s.config, s.config.id, false, { driver: { send }, now: () => throttleNow + offset });
  try {
    const first = await pass(0);
    expect(first.messages.filter(message => message.message.includes('Assign #1'))).toHaveLength(2);
    expect(first.messages.every(message => !message.message.includes('Still verified'))).toBe(true);
    send.mockRejectedValueOnce(new Error('Controlled uncertain escalation delivery'));
    await expect(pass(10000)).rejects.toThrow('outcome unknown');
    expect((await pass(15000)).messages.every(message => !message.message.includes('Still verified'))).toBe(true);
    const second = await pass(20000);
    expect(second.messages).toHaveLength(1);
    expect(second.messages[0]).toMatchObject({ role: 'supervisor' });
    expect(second.messages[0].message).toContain('Still verified opportunity #1');
    expect((await pass(30000)).messages).toEqual([]);
  } finally { supplied.mockRestore(); s.close(); }
});

it('delivers identical source objects and retains the existing unchanged-digest suppression at the scheduled boundary', async () => {
  const s = setup();
  s.enable();
  const send = vi.fn<(message: DigestMessage) => Promise<void>>().mockResolvedValue();
  const pass = (now: number) => runSchedules(s.config, s.config.id, false, { driver: { send }, now: () => now });
  try {
    expect((await pass(throttleNow)).messages).toHaveLength(4);
    const reports = send.mock.calls.map(([message]) => message.digest!);
    const first = reports[0].sensors.find(sensor => sensor.id === 'board')!.data;
    expect(reports.every(report => report.sensors.find(sensor => sensor.id === 'board')!.data === first)).toBe(true);
    expect(reports[0].observedAt).toBe(reports[1].observedAt);
    expect((await pass(throttleNow + 10000)).messages).toEqual([]);
    expect(send).toHaveBeenCalledTimes(4);
    expect(s.capacity).toHaveBeenCalledTimes(2);
  } finally { s.close(); }
});

it('joins actual acquired runtime and canonical progress while preserving worker observation routing', async () => {
  const s = setup();
  s.enable();
  const observed = observedWorker(s);
  const send = vi.fn<(message: DigestMessage) => Promise<void>>().mockResolvedValue();
  try {
    await runSchedules(s.config, s.config.id, false, { driver: { send }, now: () => throttleNow });
    expect(observed.metadata).toHaveBeenCalledTimes(3);
    const reports = send.mock.calls.map(([message]) => message.digest!);
    expect(reports).toHaveLength(4);
    expect(reports.every(report => report.teamAdvice?.productive === 1 && report.teamAdvice.workers[0].issue === 10)).toBe(true);
    for (const [message] of send.mock.calls) {
      const data = message.digest!.sensors.find(sensor => sensor.id === 'thread-observation')!.data as { subjects: Array<{ worker: boolean }> };
      expect(data.subjects.filter(subject => subject.worker)).toHaveLength(message.role === 'coordinator' ? 1 : 0);
    }
    s.config.sensors!.board.teamAdvice!.desiredProductive = 1;
    vi.setSystemTime(throttleNow + 10000);
    send.mockClear();
    await runSchedules(s.config, s.config.id, false, { driver: { send }, now: () => throttleNow + 10000 });
    expect(send).toHaveBeenCalledTimes(4);
    expect(send.mock.calls.every(([message]) => message.digest!.teamAdvice!.opportunity === null)).toBe(true);
    expect(observed.metadata).toHaveBeenCalledTimes(6);
  } finally { observed.restore(); s.close(); }
});
