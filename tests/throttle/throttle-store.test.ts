import { afterEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as lock from '../../src/platform/node-lock.js';
import { readThrottleState, saveThrottleState, withThrottleStore } from '../../src/throttle/throttle-store.js';
import { evaluateThrottle } from '../../src/throttle/throttle-evaluate.js';
import { throttleBucket, throttleNow } from '../fixtures/throttle-fixture.js';
import { readThrottleLedger } from '../../src/throttle/throttle-ledger.js';

vi.mock('node:fs', async original => ({ ...await original<object>() }));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('shares atomic private state across commands, retains hysteresis, and fences config/source changes', () => {
  const reasons = evaluateThrottle([throttleBucket(4)], [], throttleNow).reasons;
  let statePath = '';
  withThrottleStore('example/repo', path => {
    statePath = path;
    expect(readThrottleState(path, 'config-1')).toEqual([]);
    saveThrottleState(path, 'config-1', reasons);
    expect(fs.statSync(path).mode & 0o777).toBe(0o600);
    expect(() => withThrottleStore('example/repo', () => undefined)).toThrow('busy');
  });
  withThrottleStore('example/repo', path => {
    expect(path).toBe(statePath);
    expect(readThrottleState(path, 'config-1')).toEqual(reasons);
    expect(readThrottleState(path, 'config-2')).toEqual([]);
  });
});

it('refuses corrupt/unreadable state and unwritable storage without running a new admission', () => {
  withThrottleStore('broken/repo', path => {
    fs.writeFileSync(path, '{}');
    expect(() => readThrottleState(path, 'digest')).toThrow('invalid or unreadable');
    fs.writeFileSync(path, '{');
    expect(() => readThrottleState(path, 'digest')).toThrow('invalid or unreadable');
    expect(() => readThrottleLedger(path)).toThrow('reservations invalid');
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('denied'); });
    expect(() => saveThrottleState(path, 'digest', [])).toThrow('persistence failed');
    write.mockRestore();
  });
  vi.spyOn(lock, 'acquireLock').mockImplementation(() => { throw new Error('denied'); });
  expect(() => withThrottleStore('broken/repo', () => undefined)).toThrow('lock unavailable');
});

it('refuses an unavailable state directory even after acquiring the shared writer lock', () => {
  const mkdir = fs.mkdirSync;
  vi.spyOn(fs, 'mkdirSync').mockImplementation((path, options) => {
    if (String(path).endsWith('/throttling')) throw new Error('denied');
    return mkdir(path, options);
  });
  expect(() => withThrottleStore('unavailable', () => undefined)).toThrow('directory unavailable');
});

it('uses the private home cache when the override is absent or relative and releases locks on failure', () => {
  vi.stubEnv('HOME', process.env.XDG_CACHE_HOME);
  vi.stubEnv('XDG_CACHE_HOME', 'relative');
  const mkdir = vi.spyOn(fs, 'mkdirSync').mockReturnValue(undefined);
  vi.spyOn(fs, 'writeFileSync').mockReturnValue(undefined);
  vi.spyOn(fs, 'rmSync').mockReturnValue(undefined);
  const release = vi.fn();
  vi.spyOn(lock, 'acquireLock').mockReturnValue(release);
  expect(() => withThrottleStore('example', () => { throw new Error('operation'); })).toThrow('operation');
  expect(mkdir).toHaveBeenCalledWith(expect.stringContaining('/.cache/i247/throttling'), expect.anything());
  expect(release).toHaveBeenCalledOnce();
  vi.stubEnv('XDG_CACHE_HOME', '');
  withThrottleStore('example', () => undefined);
});
