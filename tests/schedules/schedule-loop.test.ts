import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi } from 'vitest';
import { writeFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { desiredRevision } from '../../src/config/state/config-adoption.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { runSchedules } from '../../src/schedules/schedule-run.js';
import * as sensing from '../../src/sensors/sense.js';
import { scheduleFixture } from '../fixtures/schedule-fixture.js';

const empty = { version: 1, kind: 'sense', project: 'example', observedAt: '', sensors: [] };
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('runs immediately and on the default tick, retaining exclusion until SIGINT wakes it', async () => {
  const { config, directory } = scheduleFixture();
  vi.useFakeTimers();
  const sense = vi.spyOn(sensing, 'sense').mockResolvedValue(empty);
  const report = vi.fn();
  const before = process.listenerCount('SIGINT');
  const running = loopSchedules(config, 'example', report);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledTimes(1);
    await expect(loopSchedules(config, 'example', report)).resolves.toEqual({ status: 'reused', pid: process.pid,
      processIdentity: { instance: asymmetric.any(String), installation: config.root, backend: 'i247', verified: true },
      configuration: { recordedLoopAcceptedRevision: null, desiredRevision: desiredRevision(config), acceptanceBinding: 'unbound', adoption: 'unknown', consumption: 'unknown' } });
    await expect(runSchedules(config, 'example')).rejects.toThrow('Schedule overlap');
    await vi.advanceTimersByTimeAsync(59999);
    expect(report).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(report).toHaveBeenCalledTimes(2);
    expect(sense).toHaveBeenCalledTimes(6);
    expect(sense.mock.calls.filter(call => call[4] && 'shared' in call[4])).toHaveLength(2);
    expect(sense.mock.calls.filter(call => call[4] && 'report' in call[4])).toHaveLength(4);
  } finally { process.emit('SIGINT'); await running; directory.remove(); }
  expect(process.listenerCount('SIGINT')).toBe(before);
  expect(vi.getTimerCount()).toBe(0);
});

it('logs a failed pass and resumes on a configured tick without new state', async () => {
  const { config, directory } = scheduleFixture();
  vi.useFakeTimers();
  vi.spyOn(sensing, 'sense').mockResolvedValue(empty);
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const report = vi.fn();
  // Existing corrupt state is an observation failure; the loop retains the lock.
  const first = runSchedules(config, 'example', true);
  await first;
  writeFileSync(directory.path + '/.state/schedule.json', 'bad');
  const running = loopSchedules(config, 'example', report, 2, true);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('schedule loop: SyntaxError'));
    expect(report).not.toHaveBeenCalled();
    writeFileSync(directory.path + '/.state/schedule.json', '{}');
    await vi.advanceTimersByTimeAsync(2000);
    expect(report).toHaveBeenCalledTimes(1);
  } finally { process.emit('SIGTERM'); await running; }
  expect(existsSync(directory.path + '/.state/schedule.lock')).toBe(false);
  directory.remove();
});

it('finishes an active pass before releasing the lock on SIGTERM', async () => {
  const { config, directory } = scheduleFixture();
  vi.useFakeTimers();
  let finish!: (value: typeof empty) => void;
  vi.spyOn(sensing, 'sense').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const report = vi.fn();
  const running = loopSchedules(config, 'example', report, 1);
  process.emit('SIGTERM');
  expect(existsSync(directory.path + '/.state/schedule.lock')).toBe(true);
  finish(empty);
  await running;
  expect(report).toHaveBeenCalledTimes(1);
  expect(existsSync(directory.path + '/.state/schedule.lock')).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  directory.remove();
});

it('does not overlap slow passes and starts the next overdue pass immediately', async () => {
  const { config, directory } = scheduleFixture();
  vi.useFakeTimers();
  vi.spyOn(sensing, 'sense').mockImplementation(async () => { vi.setSystemTime(Date.now() + 2000); return empty; });
  const report = vi.fn().mockImplementationOnce(() => {}).mockImplementation(() => { process.emit('SIGINT'); });
  const running = loopSchedules(config, 'example', report, 1);
  await vi.advanceTimersByTimeAsync(0);
  await running;
  expect(report).toHaveBeenCalledTimes(2);
  directory.remove();
});

it('delivers from the npm prefix under minimal PATH with isolated HOME and schedule state', async () => {
  const { config, directory, set } = scheduleFixture();
  vi.useFakeTimers();
  vi.stubEnv('HOME', directory.path);
  vi.stubEnv('PATH', directory.path + '/minimal');
  vi.stubEnv('npm_config_prefix', directory.path + '/npm');
  mkdirSync(directory.path + '/npm/bin', { recursive: true });
  const output = directory.path + '/delivery.json';
  writeFileSync(directory.path + '/npm/bin/t3', `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(output)}, JSON.stringify(process.argv.slice(2)))`, { mode: 0o755 });
  set(5);
  config.scheduling!.schedules.quota.audience = ['supervisor'];
  const report = vi.fn(() => { process.emit('SIGTERM'); });
  try {
    await loopSchedules(config, 'example', report, 1);
    expect(report).toHaveBeenCalledOnce();
    expect(JSON.parse(readFileSync(output, 'utf8'))).toEqual(['thread', 'send', 'thread-s', expect.stringContaining('load: value=5')]);
    expect(existsSync(directory.path + '/.state/schedule.lock')).toBe(false);
  } finally { vi.unstubAllEnvs(); directory.remove(); }
});


it('backs off after an overdue exception and keeps running until a signal', async () => {
  const { config, directory } = scheduleFixture();
  vi.useFakeTimers();
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(sensing, 'sense').mockImplementationOnce(async () => {
    vi.setSystemTime(Date.now() + 5000);
    throw new Error('pass failed');
  }).mockResolvedValue(empty);
  const report = vi.fn(() => { process.emit('SIGINT'); });
  const running = loopSchedules(config, 'example', report, 2);
  try {
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1999);
    expect(report).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(report).toHaveBeenCalledOnce();
  } finally { process.emit('SIGINT'); await running; directory.remove(); }
});

it('refuses a foreign project or absent scheduling before acquiring a loop', async () => {
  const { config, directory } = scheduleFixture();
  try {
    await expect(loopSchedules(config, 'foreign', vi.fn())).rejects.toThrow('configured project');
    delete config.scheduling;
    await expect(loopSchedules(config, 'example', vi.fn())).rejects.toThrow('scheduling');
    expect(existsSync(directory.path + '/.state/schedule.lock')).toBe(false);
  } finally { directory.remove(); }
});
