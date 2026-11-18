import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import * as processes from '../../src/platform/process-instance.js';
import { recordRunnerObservation } from '../../src/schedules/schedule-observations.js';
import { scheduleFixture, scheduleInstallation, schedulePair } from '../fixtures/schedule-fixture.js';

afterEach(() => vi.restoreAllMocks());

it('recovers an orphan legacy lock only after every recorded scheduler owner is conclusively dead', () => {
  const s = scheduleInstallation();
  const directory = s.config.root + '/.state/schedule.lock'; mkdirSync(directory, { recursive: true });
  expect(() => schedulerOwnership(s.config, true)).toThrow('legacy lock has no verifiable dead owner');
  const declaration = schedulePair('coordinator', ['supervisor'], 'changed').digest;
  if (declaration.backend !== 'i247') throw new Error('Expected i247 declaration');
  recordRunnerObservation(s.config, 'digest', declaration, { now: Date.now(), enabled: true, nextRunAt: null });
  s.store.update((state, save) => {
    const receipt = Object.values(state!.schedules!)[0]; receipt.schedulerId = '112234';
    state!.schedules!.host = { ...receipt, backend: 't3', schedulerId: 'host-task', contents: { kind: 'prompt', prompt: 'Existing host task' } };
    state!.schedules!.disabled = { ...receipt, schedulerId: '112235', enabled: false };
    state!.guards['schedule-loop'] = { pid: 112233, source: 'Actual schedule loop startup', observedAt: new Date().toISOString() };
    state!.guards['process:112234'] = { pid: 112234, source: 'Actual foreground schedule writer', observedAt: new Date().toISOString() };
    save(state!);
  });
  const actual = processes.processInstance;
  const probe = vi.spyOn(processes, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'dead' } : pid === 112234 ? { state: 'unknown' } : actual(pid));
  expect(() => schedulerOwnership(s.config, true)).toThrow('legacy lock');
  probe.mockImplementation(pid => [112233, 112234].includes(pid) ? { state: 'dead' } : actual(pid));
  expect(() => schedulerOwnership(s.config, true, true)).toThrow('dry-run cannot retire');
  const recovered = schedulerOwnership(s.config, true);
  expect(recovered.kind).toBe('owned');
  expect(s.store.read()!.guards).toEqual({});
  if (recovered.kind === 'owned') recovered.release();
  expect(existsSync(directory)).toBe(false);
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
    const previous = JSON.parse(readFileSync(path, 'utf8'));
    previous.pid = 112233; writeFileSync(path, JSON.stringify(previous));
    const actual = processes.processInstance;
    vi.spyOn(processes, 'processInstance').mockImplementation(pid => pid === 112233 ? { state: 'dead' } : actual(pid));
    const owner = schedulerOwnership(s.config); owner.release();
    schedulerOwnership(s.config); unlinkSync(path);
    expect(() => schedulerOwnership(s.config)).toThrow('legacy lock');
  } finally { s.directory.remove(); }
});
