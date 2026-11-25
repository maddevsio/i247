import * as fs from 'node:fs';
import { spawn } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withIssueWriter } from '../../src/publication/issue-writer.js';
import { temporaryDirectory } from '../fixtures/temp-directory.js';

vi.mock('node:fs', async original => ({ ...await original<object>() }));

let directory: ReturnType<typeof temporaryDirectory>;
beforeEach(() => {
  directory = temporaryDirectory('writer-lock-');
  vi.stubEnv('XDG_CACHE_HOME', directory.path);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); directory.remove(); });

it('rejects reentry, separates issues and releases after failure', () => {
  expect(() => withIssueWriter('Owner/Repo', 8, () => {
    expect(() => withIssueWriter('owner/repo', 8, () => undefined)).toThrow('Writer busy');
    expect(withIssueWriter('owner/repo', 9, () => 'separate issue')).toBe('separate issue');
    throw new Error('Publication failed');
  })).toThrow('Publication failed');
  expect(withIssueWriter('owner/repo', 8, () => 'retry')).toBe('retry');
});

it('holds writer exclusion until asynchronous validation and publication finish', async () => {
  let refuse!: (reason: Error) => void;
  const work = new Promise<never>((_resolve, reject) => { refuse = reject; });
  const pending = withIssueWriter('owner/repo', 8, () => work);
  expect(() => withIssueWriter('owner/repo', 8, () => undefined)).toThrow('Writer busy');
  refuse(new Error('Candidate changed while validating'));
  await expect(pending).rejects.toThrow('Candidate changed');
  await expect(withIssueWriter('owner/repo', 8, async () => 'retry')).resolves.toBe('retry');
  expect(withIssueWriter('owner/repo', 8, () => 'available')).toBe('available');
});

it('refuses unavailable cache without running the operation', () => {
  vi.spyOn(fs, 'mkdirSync').mockImplementation(() => { throw new Error('private'); });
  const operation = vi.fn<() => void>();
  expect(() => withIssueWriter('owner/repo', 8, operation)).toThrow('Writer lock unavailable');
  expect(operation).not.toHaveBeenCalled();
});

it('uses the account cache when no cache override is configured', () => {
  vi.stubEnv('HOME', directory.path);
  vi.stubEnv('XDG_CACHE_HOME', undefined);
  expect(withIssueWriter('owner/repo', 8, () => true)).toBe(true);
});

it('waits for a separate writer process to finish without a manual retry', async () => {
  const script = `import { withIssueWriter } from ${JSON.stringify(new URL('../../src/publication/issue-writer.ts', import.meta.url).href)}; withIssueWriter('owner/repo', 8, () => { process.stdout.write('ready'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); });`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise<void>((resolve, reject) => { child.stdout.once('data', () => resolve()); child.once('error', reject); });
  expect(withIssueWriter('owner/repo', 8, () => 'restart')).toBe('restart');
}, 15000);

it('bounds a busy external writer wait without running the operation', async () => {
  const locks = await import('../../src/platform/node-lock.js');
  vi.spyOn(locks, 'acquireLock').mockReturnValue(undefined);
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const pause = vi.spyOn(Atomics, 'wait').mockImplementation(() => { now += 60000; return 'timed-out'; });
  const operation = vi.fn<() => void>();
  expect(() => withIssueWriter('owner/repo', 8, operation)).toThrow('after 120s');
  expect(pause).toHaveBeenCalledTimes(2);
  expect(operation).not.toHaveBeenCalled();
});

it('names the trusted writer identity and age on contention, keeping refusal immediate', async () => {
  const { commandWaiting, withPhaseProgress } = await import('../../src/platform/command-progress.ts');
  const output = vi.fn();
  vi.spyOn(process.stderr, 'write').mockImplementation(line => { output(line); return true; });
  withPhaseProgress('task-impl', () => withIssueWriter('owner/repo', 8, () => {
    expect(() => withIssueWriter('owner/repo', 8, () => undefined)).toThrow('Writer busy');
  }), { owner: 'implementer/actual-session' });
  expect(output).toHaveBeenCalledWith(expect.stringContaining('owner implementer/actual-session; age'));
  commandWaiting(null);
});

it.each(['{}', '{"owner":3,"startedAt":0}', '{"owner":"worker","startedAt":"bad"}', 'invalid'])('keeps unavailable writer identity unknown for %s', async record => {
  const { withPhaseProgress } = await import('../../src/platform/command-progress.ts');
  const output = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  withPhaseProgress('writer', () => withIssueWriter('owner/repo', 8, () => {
    vi.spyOn(fs, 'readFileSync').mockReturnValue(record);
    expect(() => withIssueWriter('owner/repo', 8, () => undefined)).toThrow('Writer busy');
  }));
  expect(output).toHaveBeenCalledWith(expect.stringContaining('owner unknown'));
});

it('shares exclusion across the repository rename and legacy cache fallback', () => {
  fs.mkdirSync(directory.path + '/project-24-7');
  withIssueWriter('maddevsio/project-24-7', 298, () => {
    expect(() => withIssueWriter('maddevsio/i247', 298, () => undefined)).toThrow('Writer busy');
  });
  expect(withIssueWriter('maddevsio/i247', 298, () => 'retry')).toBe('retry');
});
