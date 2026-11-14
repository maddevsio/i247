import * as fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withIssueWriter } from '../../src/github/issue-writer.js';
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

it('refuses unavailable cache without running the operation', () => {
  vi.spyOn(fs, 'mkdirSync').mockImplementation(() => { throw new Error('private'); });
  const operation = vi.fn();
  expect(() => withIssueWriter('owner/repo', 8, operation)).toThrow('Writer lock unavailable');
  expect(operation).not.toHaveBeenCalled();
});

it('uses the account cache when no cache override is configured', () => {
  vi.stubEnv('HOME', directory.path);
  vi.stubEnv('XDG_CACHE_HOME', undefined);
  expect(withIssueWriter('owner/repo', 8, () => true)).toBe(true);
});

it('excludes a separate process and recovers after abrupt holder exit', () => {
  const script = `import { withIssueWriter } from ${JSON.stringify(new URL('../../src/github/issue-writer.ts', import.meta.url).href)}; try { withIssueWriter('owner/repo', 8, () => process.exit(0)); } catch (error) { process.stderr.write(error.message); process.exit(2); }`;
  const child = () => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8' });
  withIssueWriter('owner/repo', 8, () => {
    const blocked = child();
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('Writer busy');
  });
  expect(child().status).toBe(0);
  expect(withIssueWriter('owner/repo', 8, () => 'restart')).toBe('restart');
}, 15000);

it('names the trusted writer identity and age on contention, keeping refusal immediate', async () => {
  const { commandWaiting, withPhaseProgress } = await import('../../src/cli/command-progress.ts');
  const output = vi.fn();
  vi.spyOn(process.stderr, 'write').mockImplementation(line => { output(line); return true; });
  withPhaseProgress('task-impl', () => withIssueWriter('owner/repo', 8, () => {
    expect(() => withIssueWriter('owner/repo', 8, () => undefined)).toThrow('Writer busy');
  }), { owner: 'implementer/actual-session' });
  expect(output).toHaveBeenCalledWith(expect.stringContaining('owner implementer/actual-session; age'));
  commandWaiting(null);
});

it.each(['{}', '{"owner":3,"startedAt":0}', '{"owner":"worker","startedAt":"bad"}', 'invalid'])('keeps unavailable writer identity unknown for %s', async record => {
  const { withPhaseProgress } = await import('../../src/cli/command-progress.ts');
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
