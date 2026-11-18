import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import * as os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { processInstance } from '../../src/platform/process-instance.js';
import { schedulerOwnership } from '../../src/schedules/schedule-ownership.js';
import { scheduleInstallation } from '../fixtures/schedule-fixture.js';

vi.mock('node:fs', { spy: true });
vi.mock('node:child_process', { spy: true });
vi.mock('node:os', { spy: true });
afterEach(() => vi.restoreAllMocks());
const boot = '00000000-0000-4000-8000-000000000000';

it('observes the actual current process without sending a signal', () => {
  const signal = vi.spyOn(process, 'kill');
  expect(processInstance(process.pid)).toEqual({ state: 'running', identity: expect.stringMatching(/^[a-f0-9-]+:\d+$/) });
  expect(processInstance(2147483647)).toEqual({ state: 'dead' });
  expect(signal).not.toHaveBeenCalled();
});

it.each(['Z', 'X'])('recognizes a %s process as conclusively stopped', state => {
  vi.mocked(readFileSync).mockReturnValueOnce(boot).mockReturnValueOnce(`1 (name with spaces) ${state} 0`);
  expect(processInstance(1)).toEqual({ state: 'dead' });
});

it('distinguishes unavailable procfs from a proved absent process', () => {
  expect(processInstance(NaN)).toEqual({ state: 'unknown' });
  expect(processInstance(-process.pid)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('no procfs'), { code: 'ENOENT' }); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockReturnValueOnce('');
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockReturnValueOnce(boot).mockImplementationOnce(() => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockReturnValueOnce(boot).mockImplementationOnce(() => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockReturnValueOnce(boot).mockReturnValueOnce('malformed');
  expect(processInstance(1)).toEqual({ state: 'unknown' });
});

it('preserves a verified live owner when only its PID stat becomes hidden', async () => {
  const { readFileSync: read } = await vi.importActual<typeof import('node:fs')>('node:fs');
  const s = scheduleInstallation(), lease = schedulerOwnership(s.config, true);
  if (lease.kind !== 'owned') throw new Error('Expected original fixture owner');
  const path = s.config.root + '/.state/schedule.lock/owner.json';
  const identity = processInstance(process.ppid);
  if (identity.state !== 'running') throw new Error('Expected visible live parent process');
  const owner = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...owner, pid: process.ppid, instance: identity.identity }));
  expect(schedulerOwnership(s.config, true)).toMatchObject({ kind: 'reused', pid: process.ppid, instance: identity.identity });
  const metadata = readFileSync(path, 'utf8'), state = s.store.read(), signal = vi.spyOn(process, 'kill');
  const visibility = vi.mocked(readFileSync).mockImplementation((...args) => {
    if (String(args[0]) === `/proc/${process.ppid}/stat`) throw Object.assign(new Error('hidden PID'), { code: 'ENOENT' });
    return read(...args);
  });
  try {
    expect(() => schedulerOwnership(s.config, true)).toThrow('process instance/liveness unavailable');
    expect(readFileSync(path, 'utf8')).toBe(metadata);
    expect(s.store.read()).toEqual(state);
    expect(signal).not.toHaveBeenCalled();
  } finally { visibility.mockRestore(); }
  expect(processInstance(process.ppid)).toEqual(identity);
  expect(schedulerOwnership(s.config, true)).toMatchObject({ kind: 'reused', pid: process.ppid, instance: identity.identity });
  lease.release();
});

it('retains uncertainty when an independent PID lookup cannot establish absence', () => {
  const read = vi.mocked(readFileSync).mockReturnValueOnce(boot).mockImplementationOnce(() => { throw Object.assign(new Error('hidden'), { code: 'ENOENT' }); });
  const priority = vi.spyOn(os, 'getPriority').mockImplementation(() => { throw new Error('unavailable'); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  read.mockReturnValueOnce(boot).mockImplementationOnce(() => { throw Object.assign(new Error('hidden'), { code: 'ENOENT' }); });
  priority.mockImplementation(() => { throw Object.assign(new Error('denied'), { info: { code: 'EACCES' } }); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
});

it('allows fresh Darwin self identity without procfs and keeps external live identity unknown', () => {
  vi.spyOn(os, 'platform').mockReturnValue('darwin');
  const fs = vi.mocked(readFileSync).mockClear(), signal = vi.spyOn(process, 'kill');
  const self = processInstance(process.pid);
  expect(self).toEqual({ state: 'running', identity: expect.stringMatching(/^self:/) });
  expect(processInstance(process.pid)).toEqual(self);
  expect(fs).not.toHaveBeenCalled();
  const probe = vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: '112233\n', stderr: '' } as ReturnType<typeof spawnSync>);
  expect(processInstance(112233)).toEqual({ state: 'unknown' });
  probe.mockReturnValue({ status: 1, stdout: '', stderr: '' } as ReturnType<typeof spawnSync>);
  expect(processInstance(112233)).toEqual({ state: 'dead' });
  expect(probe).toHaveBeenLastCalledWith('/bin/ps', ['-p', '112233', '-o', 'pid='], expect.objectContaining({ timeout: 1000 }));
  expect(signal).not.toHaveBeenCalled();
});

it('does not turn failed or incomplete Darwin probes into proof of death', () => {
  vi.spyOn(os, 'platform').mockReturnValue('darwin');
  const probe = vi.mocked(spawnSync).mockReturnValue({ error: new Error('unavailable') } as ReturnType<typeof spawnSync>);
  expect(processInstance(112233)).toEqual({ state: 'unknown' });
  probe.mockReturnValue({ status: 1, stdout: 'unexpected', stderr: '' } as ReturnType<typeof spawnSync>);
  expect(processInstance(112233)).toEqual({ state: 'unknown' });
  probe.mockReturnValue({ status: 1, stdout: '', stderr: 'permission denied' } as ReturnType<typeof spawnSync>);
  expect(processInstance(112233)).toEqual({ state: 'unknown' });
  probe.mockImplementation(() => { throw new Error('cannot execute'); });
  expect(processInstance(112233)).toEqual({ state: 'unknown' });
  vi.spyOn(os, 'platform').mockReturnValue('win32');
  expect(processInstance(112233)).toEqual({ state: 'unknown' });
});
