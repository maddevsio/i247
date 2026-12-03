import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { build } from '../scripts/build/build.mjs';
import { temporaryDirectory } from './fixtures/temp-directory.js';

vi.mock('node:child_process');
vi.mock('node:fs', async original => ({ ...await original<typeof fs>() }));
vi.mock('node:os', async original => ({ ...await original<typeof os>() }));

let temp: ReturnType<typeof temporaryDirectory>;
let lock: string;
beforeEach(() => {
  temp = temporaryDirectory('build-lock-');
  fs.mkdirSync(join(temp.path, '.state'));
  lock = join(temp.path, '.state/build.lock');
});
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); temp.remove(); });

it('reports the checkout and last recorded PID on contention timeout', () => {
  fs.writeFileSync(lock, `${process.pid}\n`);
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 75 } as ReturnType<typeof spawnSync>);
  vi.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValue(180000);
  expect(() => build(temp.path)).toThrow(`Timed out waiting for build lock ${lock} (last recorded builder PID ${process.pid})`);
  expect(fs.readFileSync(lock, 'utf8')).toBe(`${process.pid}\n`);
  expect(spawnSync).toHaveBeenCalledOnce();
});

it('refuses an ambiguous historical directory immediately and preserves it', () => {
  fs.mkdirSync(lock);
  expect(() => build(temp.path)).toThrow(`Build lock ${lock} is a directory with ambiguous ownership`);
  expect(fs.readdirSync(lock)).toEqual([]);
  expect(spawnSync).not.toHaveBeenCalled();
});

it('preserves non-contention errors opening the lock', () => {
  const lockError = Object.assign(new Error('permission denied'), { code: 'EACCES' });
  vi.spyOn(fs, 'openSync').mockImplementationOnce(() => { throw lockError; });
  expect(() => build(temp.path)).toThrow('permission denied');
});

it('refuses an unexpected lock file type', () => {
  vi.spyOn(fs, 'fstatSync').mockReturnValue({ isFile: () => false } as fs.Stats);
  expect(() => build(temp.path)).toThrow('is not a regular file');
  expect(spawnSync).not.toHaveBeenCalled();
});

it('fails closed when flock is unavailable', () => {
  vi.spyOn(os, 'platform').mockReturnValue('linux');
  const error = new Error('flock unavailable');
  vi.mocked(spawnSync).mockReturnValueOnce({ status: null, error } as ReturnType<typeof spawnSync>);
  expect(() => build(temp.path)).toThrow('using flock: flock unavailable');
});

it('uses the system flock binding on macOS and refuses unexpected exit codes', () => {
  vi.spyOn(os, 'platform').mockReturnValue('darwin');
  vi.mocked(spawnSync).mockReturnValueOnce({ status: 74 } as ReturnType<typeof spawnSync>);
  expect(() => build(temp.path)).toThrow('using /usr/bin/perl: exit 74');
  expect(spawnSync).toHaveBeenCalledWith('/usr/bin/perl', expect.arrayContaining(['-MFcntl=:flock']), { stdio: [expect.any(Number), 'ignore', 'ignore'] });
});
