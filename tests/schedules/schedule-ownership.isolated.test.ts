import * as childProcess from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as processes from '../../src/platform/process-instance.js';
import { retireDisabledSchedules, schedulerLockState, schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

vi.mock('node:child_process', { spy: true });

it('refuses duplicate writers and releases the kernel lock even when state cleanup fails', () => {
  const s = scheduleInstallation();
  const release = schedulerOwnership(s.config, true, false);
  expect(schedulerLockState(s.config)).toBe('held');
  expect(() => schedulerOwnership(s.config, false, false)).toThrow('already active');
  const state = join(s.store.directory, 'state.json');
  writeFileSync(state, 'invalid core');
  expect(release).toThrow('Corrupt managed state');
  expect(schedulerLockState(s.config)).toBe('free');
});

it('uses the lock without state writes on dry-run and releases it when real registration fails', () => {
  const s = scheduleInstallation(), before = s.store.read();
  const unavailable = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'unknown' });
  try {
    expect(() => schedulerOwnership(s.config, true, false)).toThrow('Current scheduler process instance');
    expect(schedulerLockState(s.config)).toBe('free');
    const release = schedulerOwnership(s.config, true, true);
    try { expect(schedulerLockState(s.config)).toBe('held'); }
    finally { release(); }
    expect(schedulerLockState(s.config)).toBe('free');
    expect(s.store.read()).toEqual(before);
  } finally { unavailable.mockRestore(); }
});

it('reports a non-file lock as unavailable and refuses to acquire it', () => {
  const s = scheduleInstallation();
  mkdirSync(join(s.config.root, '.state', 'schedule-loop.lock'), { recursive: true });
  expect(schedulerLockState(s.config)).toBe('unknown');
  expect(() => schedulerOwnership(s.config, true, false)).toThrow('EISDIR');
});

it('closes the descriptor after a lock helper error or unexpected exit', () => {
  const s = scheduleInstallation();
  const spawn = vi.spyOn(childProcess, 'spawnSync');
  try {
    spawn.mockReturnValueOnce({ status: null, error: new Error('helper missing') } as ReturnType<typeof childProcess.spawnSync>);
    expect(() => schedulerOwnership(s.config, true, false)).toThrow('helper missing');
    spawn.mockReturnValueOnce({ status: 74 } as ReturnType<typeof childProcess.spawnSync>);
    expect(schedulerLockState(s.config)).toBe('unknown');
    expect(schedulerLockState(s.config)).toBe('free');
  } finally { spawn.mockRestore(); }
});

it('replaces previous scheduler guards under the OS lock and preserves unrelated guard changes', () => {
  const s = scheduleInstallation();
  const previous = { pid: 999999999, source: 'Actual foreground schedule writer', observedAt: new Date().toISOString() };
  const foreign = { ...previous, pid: process.pid, source: 'Unrelated writer' };
  const unrelated = { ...foreign, pid: previous.pid - 1 };
  const unrelatedKey = `process:${unrelated.pid}`;
  s.store.update((state, save) => {
    state!.guards[unrelatedKey] = unrelated;
    state!.guards['schedule-loop'] = previous;
    state!.guards[`process:${previous.pid}`] = previous;
    save(state!);
  });
  const release = schedulerOwnership(s.config, true, false);
  try {
    expect(s.store.read()!.guards[`process:${previous.pid}`]).toBeUndefined();
    s.store.update((state, save) => { state!.guards[`process:${process.pid}`] = foreign; save(state!); });
  } finally { release(); }
  expect(s.store.read()!.guards).toEqual({ [`process:${process.pid}`]: foreign, [unrelatedKey]: unrelated });
  retireDisabledSchedules(s.config);
});
