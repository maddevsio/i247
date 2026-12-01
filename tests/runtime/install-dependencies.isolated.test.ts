import { installDependencies } from '../../src/runtime/install-dependencies.js';
import { acquireLock } from '../../src/platform/node-lock.js';
import { lockHash } from '../../scripts/build/launcher-state.mjs';
import * as child from 'node:child_process';
import * as fs from 'node:fs';
import { temporaryDirectory } from '../fixtures/temp-directory.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('node:child_process');
const receipt = '.state/dependencies-installed.json';
let temp: ReturnType<typeof temporaryDirectory>;
const cwd = process.cwd();
beforeEach(() => {
  temp = temporaryDirectory('install-unit-');
  process.chdir(temp.path);
  for (const file of ['package.json', 'package-lock.json']) fs.writeFileSync(file, '{}');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => { process.chdir(cwd); vi.restoreAllMocks(); temp.remove(); });

function npmResult(status: number | null) {
  fs.mkdirSync('node_modules', { recursive: true });
  if (status === 0) fs.writeFileSync('node_modules/.package-lock.json', 'npm tree');
  return { status } as ReturnType<typeof child.spawnSync>;
}

function staleTree() {
  fs.mkdirSync('.state');
  fs.mkdirSync('node_modules');
  fs.writeFileSync('node_modules/.package-lock.json', 'stale');
  const future = new Date(Date.now() + 60000);
  fs.utimesSync('node_modules/.package-lock.json', future, future);
}

function expectFreshInstall(mode: string) {
  const npm = vi.spyOn(child, 'spawnSync').mockImplementation(() => npmResult(0));
  expect(installDependencies(mode)).toBe(0);
  expect(npm).toHaveBeenCalledOnce();
  expect(JSON.parse(fs.readFileSync(receipt, 'utf8'))).toBe(lockHash(temp.path));
}

function holdUntilWait() {
  const release = acquireLock('.state/dependencies.lock.d')!;
  vi.spyOn(Atomics, 'wait').mockImplementation(() => { release(); return 'timed-out'; });
}

it('reuses only a successful hash receipt after waiting, independent of marker timestamps', () => {
  const npm = vi.spyOn(child, 'spawnSync').mockImplementation(() => npmResult(0));
  expect(installDependencies('auto')).toBe(0);
  expect(JSON.parse(fs.readFileSync(receipt, 'utf8'))).toBe(lockHash(temp.path));
  expect(installDependencies('auto')).toBe(0);
  expect(npm).toHaveBeenCalledOnce();
  npm.mockClear();
  fs.utimesSync('node_modules/.package-lock.json', 1, 1);
  fs.writeFileSync('.state/dependencies.holder', '123');
  holdUntilWait();
  expect(installDependencies('setup')).toBe(0);
  expect(npm).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('holder 123 stopped; recovering stale install'));
  expect(fs.existsSync('.state/dependencies.holder')).toBe(false);
});

it.each([null, '"wrong hash"', 'corrupt'])('installs after a wait when receipt %s does not prove the lock', value => {
  staleTree();
  if (value !== null) fs.writeFileSync(receipt, value);
  holdUntilWait();
  expectFreshInstall('setup');
});

it.each([null, 1, 0])('invalidates receipts before npm status %s and before uncertain execution', status => {
  fs.mkdirSync('.state');
  fs.writeFileSync(receipt, '"old receipt"');
  const npm = vi.spyOn(child, 'spawnSync').mockImplementation(() => npmResult(status));
  expect(installDependencies('auto')).toBe(status === 0 ? 0 : 1);
  expect(fs.existsSync('node_modules/.package-lock.json')).toBe(status === 0);
  expect(fs.existsSync(receipt)).toBe(status === 0);
  if (status === 0) {
    expect(JSON.parse(fs.readFileSync(receipt, 'utf8'))).toBe(lockHash(temp.path));
    expect(fs.readFileSync('node_modules/.package-lock.json', 'utf8')).toBe('npm tree');
  }
  expect(fs.existsSync('.state/dependencies.lock.d')).toBe(false);
  npm.mockImplementation(() => { throw new Error('spawn failure'); });
  expect(() => installDependencies('setup')).toThrow('spawn failure');
  for (const path of [receipt, '.state/dependencies.holder', '.state/dependencies.lock.d']) expect(fs.existsSync(path)).toBe(false);
});

it('refuses a successful npm exit if the lock changed during installation', () => {
  vi.spyOn(child, 'spawnSync').mockImplementation(() => {
    const result = npmResult(0);
    fs.writeFileSync('package-lock.json', '{"changed":true}');
    return result;
  });
  expect(installDependencies('setup')).toBe(1);
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining('lock changed during npm ci'));
  expect(fs.existsSync(receipt)).toBe(false);
  expect(fs.existsSync('node_modules/.package-lock.json')).toBe(false);
});

it.each(['package.json', 'package-lock.json'])('preserves Make auto preflight for newer %s', file => {
  const npm = vi.spyOn(child, 'spawnSync').mockImplementation(() => npmResult(0));
  expect(installDependencies('auto')).toBe(0);
  const future = new Date(Date.now() + 60000);
  fs.utimesSync(file, future, future);
  expect(installDependencies('auto')).toBe(0);
  expect(npm).toHaveBeenCalledTimes(2);
});


it('cannot promote a legacy launcher stamp through auto admission', () => {
  staleTree();
  fs.writeFileSync('.state/launcher-dependencies.json', JSON.stringify(lockHash(temp.path)));
  expectFreshInstall('auto');
});
