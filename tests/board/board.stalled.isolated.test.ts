import { expect, it, vi } from 'vitest';
import { boardState, issue, owned } from '../fixtures/board-fixture.js';
import { issueInstallation } from '../fixtures/github-update/issue-installation.js';
import { projectBoard } from '../../src/board/board.js';
import { renderBoard } from '../../src/board/render-board.js';
import { bodyTime } from '../fixtures/github-fixture.js';
import { sense, renderSense } from '../../src/sensors/sense.js';
import { compactDigest } from '../../src/notifications/compact-digest.js';
import { humanDigest } from '../../src/notifications/human-digest.js';
import { scheduleComparison } from '../../src/schedules/schedule-comparison.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import type { DigestMessage } from '../../src/schedules/schedule-driver.js';
import { mockSharedSensorWorker, scheduleFixture } from '../fixtures/schedule-fixture.js';
import { renameRoles } from '../fixtures/role-capability-fixture.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { boardSensor, boardBrief, boardHumanBrief } from '../../src/sensors/board-summary.js';

it('shows one signal per stalled task and selected-advice guidance once without extra reads', () => {
  boardState.issues = [issue(1, owned(1)), issue(2, owned(2)), issue(3)];
  boardState.config.tasks.stall = { ownReturns: 3, externalReturns: 3, afterHours: 2 };
  const now = Date.parse(bodyTime);
  const quiet = projectBoard(boardState.config, 'example', now);
  const count = boardState.calls.length;
  expect(renderBoard(quiet)).not.toContain('Use the selected stalled-task advice');
  expect(renderBoard(quiet)).not.toContain('⚠ stalled');
  boardState.calls = [];
  const stalled = projectBoard(boardState.config, 'example', now + 2 * 3600000);
  expect(boardState.calls).toHaveLength(count);
  const text = renderBoard(stalled);
  expect(text.match(/⚠ stalled/g)).toHaveLength(2);
  expect(text.match(/Use the selected stalled-task advice/g)).toHaveLength(1);
  expect(text).toContain('Identify the remaining user outcome and remove unnecessary scope.');
  expect(stalled.tasks[0].stalled).toMatchObject({ ageHours: 2, totalAgeHours: 2, ageBaseline: 'assignment', ownReturns: 0, externalReturns: 0 });
});

it('keeps the detector and observed triage reaction when advice is disabled, without inventing progress', () => {
  const state = owned(4);
  state.triage = { requestId: 'triage', assignmentId: state.assignment!.id, at: bodyTime, action: 'keep', reason: 'Await stable contract',
    role: 'coordinator', sessionId: 'thread-c', counts: { ownReturns: 0, externalReturns: 0, ageHours: 0 } };
  boardState.issues = [issue(4, state)];
  boardState.config.tasks.stall = { ownReturns: 3, externalReturns: 3, afterHours: 1, advice: { enabled: false, rules: [] } };
  const board = projectBoard(boardState.config, 'example', Date.parse(bodyTime) + 2 * 3600000);
  expect(board.tasks[0].stalled).toMatchObject({ advice: null, ageBaseline: 'triage', reaction: { outcome: 'unknown', proof: null } });
  const text = renderBoard(board);
  expect(text).toContain('⚠ stalled');
  expect(text).toContain('Triage keep: Await stable contract; next proof: unknown; outcome: unknown');
  expect(text).not.toContain('Use the selected stalled-task advice');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(bodyTime));
  try {
    const data = boardSensor.read(boardState.config, 'example');
    expect(data.snapshot!.tasks[0].stalled!.line).toBeNull();
    expect(boardBrief(data)).toContain('Triage keep: Await stable contract; next proof: unknown; outcome: unknown');
    expect(boardHumanBrief(data)).not.toContain('Triage keep');
  } finally { clock.mockRestore(); }
});

it('composes stalled advice independently of team advice from one acquisition and compares selected levels rather than clock ages', async () => {
  boardState.issues = [issue(1, owned(1))];
  boardState.config.tasks.stall = { ownReturns: 3, externalReturns: 3, afterHours: 1, advice: { enabled: true, rules: [
    { level: 1, metric: 'ageHours', at: 1, action: 'Handoff the stable contract.' },
    { level: 2, metric: 'ageHours', at: 3, action: 'Remove unnecessary scope.' },
  ] } };
  const at = Date.parse(bodyTime) + 2 * 3600000;
  vi.useFakeTimers().setSystemTime(at);
  try {
    const report = await sense(boardState.config, 'example', 'board');
    const calls = [...boardState.calls];
    const rendered = [renderSense(report), compactDigest(report)];
    const human = humanDigest({ role: 'coordinator', threadId: 'c', message: '', digest: report }, 'en');
    expect(human).not.toContain('Handoff the stable contract.');
    expect(human).not.toContain('#1: ⚠ stalled');
    expect(rendered.every(text => text.includes('#1: ⚠ stalled') && text.includes('Handoff the stable contract.'))).toBe(true);
    expect(rendered.every(text => !text.includes('Team:'))).toBe(true);
    expect(boardState.calls).toEqual(calls);
    const comparison = scheduleComparison(report, undefined, at, 300000).data;
    vi.setSystemTime(at + 600000);
    boardState.calls = [];
    const later = await sense(boardState.config, 'example', 'board');
    expect(renderSense(later)).not.toBe(renderSense(report));
    expect(boardState.calls).toEqual(calls);
    expect(scheduleComparison(later, undefined, at + 600000, 300000).data).toBe(comparison);
    vi.setSystemTime(at + 3600000);
    const escalated = await sense(boardState.config, 'example', 'board');
    expect(renderSense(escalated)).toContain('Remove unnecessary scope.');
    expect(scheduleComparison(escalated, undefined, at + 3600000, 300000).data).not.toBe(comparison);
  } finally { vi.useRealTimers(); }
});

it('delivers stalled thresholds through renamed audiences with team advice off and suppresses ticking ages', async () => {
  mockSharedSensorWorker();
  const fixture = scheduleFixture('threshold');
  const config = boardState.config;
  config.root = fixture.config.root;
  boardState.storage = issueInstallation(config);
  config.scheduling = fixture.config.scheduling;
  renameRoles(config, { coordinator: 'execution-lead', supervisor: 'planning-lead' });
  config.scheduling!.threads = { 'execution-lead': 'thread-c', 'planning-lead': 'thread-s' };
  const schedule = config.scheduling!.schedules.quota;
  if (schedule.backend === 'i247') schedule.contents.sensors = ['board'];
  schedule.owner = 'execution-lead'; schedule.audience = ['planning-lead', 'execution-lead'];
  config.sensors = { board: sensorConfigSchema.parse({}) };
  config.tasks.stall = { ownReturns: 3, externalReturns: 3, afterHours: 1, advice: { enabled: true, rules: [
    { level: 1, metric: 'ageHours', at: 1, action: 'Handoff the stable contract.' },
    { level: 2, metric: 'ageHours', at: 3, action: 'Remove unnecessary scope.' },
  ] } };
  const state = owned(1);
  boardState.issues = [issue(1, state)];
  const start = Date.parse(bodyTime) + 2 * 3600000;
  vi.useFakeTimers().setSystemTime(start);
  const send = vi.fn<(message: DigestMessage) => void>();
  const pass = (at: number) => {
    vi.setSystemTime(at);
    return runSchedules(config, 'example', false, { driver: { send }, now: () => at });
  };
  try {
    const first = await pass(start);
    expect(first.messages.map(message => message.role)).toEqual(['planning-lead', 'execution-lead']);
    expect(first.messages.every(message => message.message.includes('Handoff the stable contract.'))).toBe(true);
    const delivered: DigestMessage[] = send.mock.calls.map(([message]) => message);
    const boards = delivered.map(message => message.digest!.sensors.find(sensor => sensor.id === 'board')!.data as ReturnType<typeof boardSensor.read>);
    expect(boards[1].snapshot).toBe(boards[0].snapshot);
    expect(boards[0].snapshot!.tasks[0].stalled).toBe(boards[0].snapshot!.tasks[0].facts.stalled);
    expect(delivered.every(message => message.digest!.teamAdvice === undefined)).toBe(true);
    const calls = [...boardState.calls];
    boardState.calls = [];
    expect((await pass(start + 600000)).messages).toEqual([]);
    expect(boardState.calls).toEqual(calls);
    expect((await pass(start + 3600000)).messages.every(message => message.message.includes('Remove unnecessary scope.'))).toBe(true);
    expect(send).toHaveBeenCalledTimes(4);
    state.triage = { requestId: 'reaction', assignmentId: state.assignment!.id, at: new Date(start + 3600000).toISOString(),
      action: 'keep', reason: 'Await stable contract', role: 'execution-lead', sessionId: 'thread-c',
      counts: { ownReturns: 0, externalReturns: 0, ageHours: 3 } };
    boardState.issues = [issue(1, state)];
    const reaction = await pass(start + 3610000);
    expect(reaction.messages.map(message => message.role)).toEqual(['planning-lead', 'execution-lead']);
    expect(reaction.messages.every(message => message.message.includes('Await stable contract') && message.message.includes('next proof: unknown; outcome: unknown'))).toBe(true);
    expect((await pass(start + 3620000)).messages).toEqual([]);
  } finally { vi.useRealTimers(); fixture.directory.remove(); }
});
