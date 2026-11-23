import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import * as os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { processInstance } from '../../src/platform/process-instance.js';

vi.mock('node:fs', { spy: true });
vi.mock('node:child_process', { spy: true });
vi.mock('node:os', { spy: true });
afterEach(() => vi.restoreAllMocks());
const boot = '00000000-0000-4000-8000-000000000000';

it('observes the actual current process without sending a signal', () => {
  const signal = vi.spyOn(process, 'kill');
  expect(processInstance(process.pid)).toEqual({ state: 'running', identity: asymmetric.stringMatching(/^[a-f0-9-]+:\d+$/) });
  expect(processInstance(2147483647)).toEqual({ state: 'unknown' });
  expect(signal).not.toHaveBeenCalled();
});

it.each(['Z', 'X'])('recognizes a %s process as conclusively stopped', state => {
  vi.mocked(readFileSync).mockReturnValueOnce(boot).mockReturnValueOnce(`1 (name with spaces) ${state} 0`);
  expect(processInstance(1)).toEqual({ state: 'dead' });
});

it('keeps unavailable or malformed procfs identity unknown', () => {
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

it('allows fresh Darwin self identity without procfs and keeps external live identity unknown', () => {
  vi.spyOn(os, 'platform').mockReturnValue('darwin');
  const fs = vi.mocked(readFileSync).mockClear(), signal = vi.spyOn(process, 'kill');
  const self = processInstance(process.pid);
  expect(self).toEqual({ state: 'running', identity: asymmetric.stringMatching(/^self:/) });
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
