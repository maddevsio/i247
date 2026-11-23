import { readJsonMapping } from '../fixtures/input/json-mapping.js';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import * as processes from '../../src/platform/process-instance.js';
import { scheduleStore } from '../../src/schedules/schedule-store.js';
import { scheduleFixture, scheduleInstallation } from '../fixtures/schedule-fixture.js';

afterEach(() => vi.restoreAllMocks());

it('preserves an active ownerless legacy lock despite earlier dead guards', () => {
  const s = scheduleInstallation(), legacy = scheduleStore(s.config.root);
  legacy.lock();
  s.store.update((state, save) => {
    state!.guards['schedule-loop'] = { pid: 112233, source: 'Earlier actual loop', observedAt: '2026-11-17T00:00:00Z' };
    save(state!);
  });
  const before = s.store.read(), actual = processes.processInstance;
  vi.spyOn(processes, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'dead' } : actual(pid));
  expect(() => schedulerOwnership(s.config, true)).toThrow('legacy lock has no instance-bound owner');
  expect(s.store.read()).toEqual(before);
  expect(existsSync(s.config.root + '/.state/schedule.lock/owner.json')).toBe(false);
  expect(() => legacy.release()).not.toThrow();
});

it('requires actual current identity before acquiring and distinguishes dry-run loops from live service', () => {
  const s = scheduleInstallation();
  const probe = vi.spyOn(processes, 'processInstance').mockReturnValue({ state: 'unknown' });
  expect(() => schedulerOwnership(s.config)).toThrow('current process instance unavailable');
  expect(existsSync(s.config.root + '/.state/schedule.lock')).toBe(false);
  probe.mockRestore();
  const dry = schedulerOwnership(s.config, true, true);
  expect(() => schedulerOwnership(s.config, true)).toThrow('already active');
  if (dry.kind === 'owned') dry.release();
});

it('retains unmanaged scheduler exclusion without inventing initialized installation state', () => {
  const s = scheduleFixture();
  try {
    schedulerOwnership(s.config);
    const path = s.config.root + '/.state/schedule.lock/owner.json';
    const previous = readJsonMapping(readFileSync(path, 'utf8'));
    previous.pid = 112233; writeFileSync(path, JSON.stringify(previous));
    const actual = processes.processInstance;
    vi.spyOn(processes, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'dead' } : actual(pid));
    const owner = schedulerOwnership(s.config); owner.release();
    schedulerOwnership(s.config); unlinkSync(path);
    expect(() => schedulerOwnership(s.config)).toThrow('legacy lock');
  } finally { s.directory.remove(); }
});
