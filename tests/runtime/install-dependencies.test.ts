import * as child from 'node:child_process';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installDependencies } from '../../src/runtime/install-dependencies.js';
import { acquireLock } from '../../src/runtime/node-lock.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:child_process');

let temp: ReturnType<typeof temporaryDirectory>;
const cwd = process.cwd();
beforeEach(() => {
  temp = temporaryDirectory('install-unit-');
  process.chdir(temp.path);
  for (const file of ['package.json', 'package-lock.json']) fs.writeFileSync(file, '{}');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { process.chdir(cwd); vi.restoreAllMocks(); temp.remove(); });

it('recovers stale installation diagnostics and rechecks fresh dependencies after waiting', () => {
  fs.mkdirSync('.state');
  fs.writeFileSync('.state/dependencies.holder', '123');
  fs.mkdirSync('node_modules');
  fs.writeFileSync('node_modules/.package-lock.json', '');
  const release = acquireLock('.state/dependencies.lock.d')!;
  vi.spyOn(Atomics, 'wait').mockImplementation(() => { release(); return 'timed-out'; });
  const npm = vi.spyOn(child, 'spawnSync');
  expect(installDependencies('setup')).toBe(0);
  expect(npm).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('holder 123 stopped; recovering stale install'));
  expect(fs.existsSync('.state/dependencies.holder')).toBe(false);
});

it.each([null, 1, 0])('cleans up after npm status %s, leaves failed trees stale, and retries', status => {
  const npm = vi.spyOn(child, 'spawnSync').mockImplementation(() => {
    fs.mkdirSync('node_modules', { recursive: true });
    if (status === 0) fs.writeFileSync('node_modules/.package-lock.json', 'npm tree');
    return { status } as ReturnType<typeof child.spawnSync>;
  });
  expect(installDependencies('auto')).toBe(status === 0 ? 0 : 1);
  expect(fs.existsSync('node_modules/.package-lock.json')).toBe(status === 0);
  if (status === 0) expect(fs.readFileSync('node_modules/.package-lock.json', 'utf8')).toBe('npm tree');
  expect(fs.existsSync('.state/dependencies.lock.d')).toBe(false);
  npm.mockImplementation(() => { throw new Error('spawn failure'); });
  expect(() => installDependencies('setup')).toThrow('spawn failure');
  expect(fs.existsSync(join(temp.path, '.state/dependencies.holder'))).toBe(false);
  expect(fs.existsSync('.state/dependencies.lock.d')).toBe(false);
});
