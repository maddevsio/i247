import { expect, it, vi } from 'vitest';
import { boardState, issue } from '../fixtures/board-fixture.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { throttleNow, throttleSnapshot } from '../fixtures/throttle-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { builtinSensors } from '../../src/sensors/builtin-sensors.js';
import { projectBoard } from '../../src/board/board.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { mkdirSync } from 'node:fs';

function setup() {
  const directory = temporaryDirectory('scheduled-team-advice-');
  const config = boardState.config;
  config.root = directory.path + '/project';
  mkdirSync(config.root);
  config.state.directory = directory.path + '/managed';
  config.sensors = { capacity: sensorConfigSchema.parse({}), board: sensorConfigSchema.parse({}) };
  const declaration = { backend: 'i247', owner: config.topology.coordinator, timing: { kind: 'interval', intervalSeconds: 10 },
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
    expect(enabled.messages.every(message => message.message.includes('Team: productive=unknown waiting=unknown unknown=unknown'))).toBe(true);
    expect(enabled.messages.every(message => message.message.split('Team:').length === 2)).toBe(true);
    expect(enabled.messages.every(message => !message.message.includes('Assign #'))).toBe(true);
    expect(send).not.toHaveBeenCalled();
  } finally { s.close(); }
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
