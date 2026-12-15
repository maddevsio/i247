import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterEach, expect, it, vi, onTestFinished } from 'vitest';
import { mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as runtime from '../../src/runtime/loaded-runtime.js';
import { activateRuntime } from '../../src/runtime/verified-runtime.js';
import { loopSchedules } from '../../src/schedules/schedule-loop.js';
import { scheduleStatus } from '../../src/schedules/schedule-observations.js';
import { schedulerLockState } from '../../src/schedules/schedule-ownership.js';
import { scheduleInstallation, testSchedule } from '../fixtures/schedule-fixture.js';
import * as sensing from '../../src/sensors/sense.js';

vi.mock('../../src/runtime/loaded-runtime.js', { spy: true });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const oldSha = 'a'.repeat(40), nextSha = 'b'.repeat(40);
const empty = { version: 1 as const, kind: 'sense' as const, project: 'example', observedAt: '', sensors: [] };

function selectRelease(root: string, sha: string) {
  activateRuntime(root, release => {
    mkdirSync(join(release, 'dist'));
    writeFileSync(join(release, 'dist/release.json'), JSON.stringify({ sha }));
    return sha;
  }, vi.fn());
}

it('finishes an in-flight pass across activation, releases the lock, and records a replacement pass', async () => {
  const { config, directory } = testSchedule();
  const root = join(directory.path, 'runtime'), stable = join(root, 'bin/i247');
  selectRelease(root, oldSha);
  vi.stubEnv('I247_INVOKED_LAUNCHER', stable);
  const load = runtime.loadedRuntime;
  const actual = (await vi.importActual<typeof runtime>('../../src/runtime/loaded-runtime.js')).loadedRuntime;
  vi.mocked(load).mockReturnValue(actual(readlinkSync(join(root, 'current'))));
  let finish!: (result: typeof empty) => void;
  const sense = vi.spyOn(sensing, 'sense').mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const report = vi.fn(), old = loopSchedules(config, 'example', report);
  onTestFinished(() => { process.emit('SIGTERM'); });
  selectRelease(root, nextSha);
  expect(schedulerLockState(config)).toBe('held');
  expect(scheduleStatus(config).loop.observation).toMatchObject({ sha: oldSha, stableLauncher: true });
  expect(report).not.toHaveBeenCalled();
  finish(empty);
  await expect(old).rejects.toThrow(`active runtime is ${nextSha}`);
  expect(report).toHaveBeenCalledOnce();
  expect(schedulerLockState(config)).toBe('free');
  vi.mocked(load).mockReturnValue(actual(readlinkSync(join(root, 'current'))));
  sense.mockResolvedValue(empty);
  await loopSchedules(config, 'example', () => {
    expect(scheduleStatus(config).loop.observation).toMatchObject({
      pid: process.pid, sha: nextSha, firstSuccess: asymmetric.any(String),
    });
    process.emit('SIGTERM');
  });
  expect(schedulerLockState(config)).toBe('free');
});

it('retries an invalid managed-state schema without releasing the lock and clears the failure on recovery', async () => {
  vi.useFakeTimers();
  const { config, store } = scheduleInstallation();
  config.scheduling = { command: ['unused'], alias: 'controlled', schedules: {}, threads: {} };
  const path = join(store.directory, 'state.json'), before = readFileSync(path, 'utf8');
  const log = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const report = vi.fn(() => writeFileSync(path, JSON.stringify({ ...JSON.parse(before), guards: [] })));
  const loop = loopSchedules(config, config.id, report, 1);
  try {
    await vi.advanceTimersByTimeAsync(2000);
    expect(report).toHaveBeenCalledOnce();
    expect(scheduleStatus(config)).toMatchObject({
      healthy: false, loop: { observation: { failure: { count: 2, reason: asymmetric.stringContaining('Invalid managed state schema') } } },
    });
    expect(log).toHaveBeenCalled();
    expect(schedulerLockState(config)).toBe('held');
    report.mockImplementation(() => {});
    writeFileSync(path, before);
    await vi.advanceTimersByTimeAsync(1000);
    expect(report).toHaveBeenCalledTimes(2);
    expect(scheduleStatus(config).loop.observation?.failure).toBeUndefined();
  } finally {
    writeFileSync(path, before);
    process.emit('SIGTERM');
    await loop;
  }
});
