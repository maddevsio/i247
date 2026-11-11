import { execFileSync } from 'node:child_process';
import { fstatSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withIssueWriter } from '../src/issue-writer.js';
import { temporaryDirectory } from './temp-directory.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
let directory: ReturnType<typeof temporaryDirectory>;
beforeEach(() => {
  directory = temporaryDirectory('writer-lock-');
  vi.stubEnv('XDG_CACHE_HOME', directory.path);
  vi.mocked(execFileSync).mockReset().mockReturnValue('');
});
afterEach(() => { vi.unstubAllEnvs(); directory.remove(); });

it('holds an inherited descriptor through the operation, rejects reentry and releases after failure', () => {
  let descriptor = -1;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    expect(command).toBe('flock');
    expect(args).toEqual(['--exclusive', '--nonblock', '--conflict-exit-code', '2', '3']);
    descriptor = (options!.stdio as number[])[3];
    expect(fstatSync(descriptor).isFile()).toBe(true);
    return '';
  });
  expect(() => withIssueWriter('Owner/Repo', 8, () => {
    expect(() => withIssueWriter('owner/repo', 8, () => undefined)).toThrow('Writer busy');
    expect(withIssueWriter('owner/repo', 9, () => 'separate issue')).toBe('separate issue');
    throw new Error('Publication failed');
  })).toThrow('Publication failed');
  expect(() => fstatSync(descriptor)).toThrow();
  expect(withIssueWriter('owner/repo', 8, () => 'retry')).toBe('retry');
});

it.each([2, 1])('refuses lock acquisition failure %s and closes its descriptor', status => {
  let descriptor = -1;
  vi.mocked(execFileSync).mockImplementation((_command, _args, options) => {
    descriptor = (options!.stdio as number[])[3];
    throw Object.assign(new Error('private process output'), { status });
  });
  const operation = vi.fn();
  expect(() => withIssueWriter('owner/repo', 8, operation)).toThrow(status === 2 ? 'Writer busy' : 'Writer lock unavailable');
  expect(operation).not.toHaveBeenCalled();
  expect(() => fstatSync(descriptor)).toThrow();
});

it('uses the account cache when no cache override is configured', () => {
  vi.stubEnv('XDG_CACHE_HOME', undefined);
  expect(withIssueWriter('owner/repo', 8, () => true)).toBe(true);
});

it('excludes a separate process and recovers after process exit without a stale lock', async () => {
  const real = await vi.importActual<typeof import('node:child_process')>('node:child_process');
  vi.mocked(execFileSync).mockImplementation(real.execFileSync);
  const script = `import { withIssueWriter } from ${JSON.stringify(new URL('../src/issue-writer.ts', import.meta.url).href)}; try { withIssueWriter('owner/repo', 8, () => process.exit(0)); } catch (error) { process.stderr.write(error.message); process.exit(2); }`;
  const child = () => real.spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8' });
  withIssueWriter('owner/repo', 8, () => {
    const blocked = child();
    expect(blocked.status).toBe(2);
    expect(blocked.stderr).toContain('Writer busy');
  });
  expect(child().status).toBe(0);
  expect(withIssueWriter('owner/repo', 8, () => 'restart')).toBe('restart');
});
