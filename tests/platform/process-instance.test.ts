import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { processInstance } from '../../src/platform/process-instance.js';

vi.mock('node:fs', { spy: true });
afterEach(() => vi.restoreAllMocks());

it('observes the actual current process without sending a signal', () => {
  const signal = vi.spyOn(process, 'kill');
  expect(processInstance(process.pid)).toEqual({ state: 'running', identity: expect.stringMatching(/^[a-f0-9-]+:\d+$/) });
  expect(signal).not.toHaveBeenCalled();
});

it.each(['Z', 'X'])('recognizes a %s process as conclusively stopped', state => {
  vi.mocked(readFileSync).mockReturnValueOnce(`1 (name with spaces) ${state} 0`);
  expect(processInstance(1)).toEqual({ state: 'dead' });
});

it('keeps unreadable or malformed process evidence unknown', () => {
  vi.mocked(readFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); });
  expect(processInstance(1)).toEqual({ state: 'dead' });
  vi.mocked(readFileSync).mockImplementationOnce(() => { throw Object.assign(new Error('denied'), { code: 'EACCES' }); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockReturnValueOnce('malformed');
  expect(processInstance(1)).toEqual({ state: 'unknown' });
  vi.mocked(readFileSync).mockReturnValueOnce(`1 (node) S ${Array(18).fill('0').join(' ')} 123`)
    .mockImplementationOnce(() => { throw new Error('boot identity unavailable'); });
  expect(processInstance(1)).toEqual({ state: 'unknown' });
});
