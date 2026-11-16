import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { acquireLock, waitForLock } from '../../src/platform/node-lock.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', async original => ({ ...await original<object>() }));

let temp: ReturnType<typeof temporaryDirectory>;
let lock: string;
beforeEach(() => { temp = temporaryDirectory('node-lock-'); lock = join(temp.path, 'lock'); });
afterEach(() => { vi.restoreAllMocks(); temp.remove(); });
const failure = (code: string) => Object.assign(new Error(code), { code });

it('records identity, excludes live holders, and releases only its own holder', () => {
  vi.spyOn(Date, 'now').mockReturnValue(10000);
  vi.spyOn(process, 'uptime').mockReturnValue(1);
  const release = acquireLock(lock)!;
  expect(fs.readdirSync(lock)[0]).toMatch(new RegExp(`^${process.pid}-9000-`));
  expect(acquireLock(lock)).toBeUndefined();
  release();
  const next = acquireLock(lock)!;
  release(); // A repeated cleanup must not remove another holder.
  expect(acquireLock(lock)).toBeUndefined();
  next();
});

it('recovers a dead holder and an incomplete acquisition, never unknown or inaccessible holders', () => {
  fs.mkdirSync(lock);
  fs.mkdirSync(join(lock, '123-1000-abc'));
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw failure('ESRCH'); });
  acquireLock(lock)!();
  expect(fs.existsSync(lock)).toBe(false);
  fs.mkdirSync(lock);
  acquireLock(lock)!();
  fs.mkdirSync(lock);
  fs.mkdirSync(join(lock, 'unknown'));
  expect(acquireLock(lock)).toBeUndefined();
  fs.rmdirSync(join(lock, 'unknown'));
  fs.mkdirSync(join(lock, '123-2000-abc'));
  kill.mockImplementation(() => { throw failure('EPERM'); });
  expect(() => acquireLock(lock)).toThrow('EPERM');
});

it('backs off with a cap and rechecks after contention', () => {
  const release = acquireLock(lock)!;
  const delays: number[] = [];
  vi.spyOn(Atomics, 'wait').mockImplementation((_array, _index, _value, delay) => {
    delays.push(delay!);
    if (delays.length === 8) release();
    return 'timed-out';
  });
  const waiting = waitForLock(lock);
  expect(waiting.waited).toBe(true);
  expect(delays).toEqual([10, 20, 40, 80, 160, 250, 250, 250]);
  waiting.release();
  const immediate = waitForLock(lock);
  expect(immediate.waited).toBe(false);
  immediate.release();
});

it('handles directory races without deleting successors and propagates filesystem failures', () => {
  const mkdir = vi.spyOn(fs, 'mkdirSync');
  mkdir.mockImplementationOnce(() => { throw failure('ENOENT'); });
  expect(acquireLock(lock)).toBeUndefined();
  mkdir.mockImplementationOnce(() => { throw failure('EACCES'); });
  expect(() => acquireLock(lock)).toThrow('EACCES');
  mkdir.mockImplementationOnce(() => undefined).mockImplementationOnce(() => { throw failure('ENOENT'); });
  expect(acquireLock(lock)).toBeUndefined();
  mkdir.mockReset();
  mkdir.mockImplementationOnce(() => { throw failure('EEXIST'); });
  vi.spyOn(fs, 'readdirSync').mockImplementationOnce(() => { throw failure('ENOENT'); });
  expect(acquireLock(lock)).toBeUndefined();
});

it('retries when the directory disappears while initializing its holder', () => {
  const mkdir = fs.mkdirSync;
  vi.spyOn(fs, 'mkdirSync').mockImplementationOnce(mkdir).mockImplementationOnce(() => { throw failure('ENOENT'); });
  expect(acquireLock(lock)).toBeUndefined();
  expect(fs.readdirSync(lock)).toEqual([]);
});

it.each([{ entries: [] }, { entries: ['successor'] }])('does not enter a replacement directory with holder entries $entries', ({ entries }) => {
  vi.spyOn(fs, 'readdirSync').mockReturnValueOnce(entries as never);
  expect(acquireLock(lock)).toBeUndefined();
  expect(fs.readdirSync(lock)).toEqual([]);
});

it('services heartbeats during a long synchronous lock wait', () => {
  const release = acquireLock(lock)!;
  let now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(Atomics, 'wait').mockImplementation(() => { now += 10000; release(); return 'timed-out'; });
  const acquired = waitForLock(lock);
  expect(acquired.waited).toBe(true);
  acquired.release();
});
