import * as child from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubCore, githubExec, githubSpawn, GithubRateLimit, rethrowGithubRateLimit } from '../../src/github/github-process.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.resetAllMocks());
const options = { encoding: 'utf8' as const };
const quota = { resources: { core: { remaining: 0, limit: 5000, reset: Date.parse('2026-11-11T14:33:00Z') / 1000 } } };
function core(value: unknown = quota) {
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify(value) } as ReturnType<typeof child.spawnSync>);
}
it('reads sanitized core quota and keeps malformed, failed and throwing observations unknown', () => {
  core();
  expect(githubCore()).toEqual({ remaining: 0, limit: 5000, resets_at: '2026-11-11T14:33:00.000Z' });
  expect(child.spawnSync).toHaveBeenCalledWith('gh', ['api', '--hostname', 'github.com', 'rate_limit', '--include'], expect.objectContaining({ timeout: 30000 }));
  core({}); expect(githubCore()).toBeNull();
  vi.mocked(child.spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof child.spawnSync>); expect(githubCore()).toBeNull();
  vi.mocked(child.spawnSync).mockImplementation(() => { throw new Error('missing gh'); }); expect(githubCore()).toBeNull();
});
it.each(['403', '429'])('sanitizes %s rate limits for a write and allows explicit retry', code => {
  core();
  const error = Object.assign(new Error('private'), { stderr: `gh: API rate limit exceeded (HTTP ${code})\nprivate` });
  vi.mocked(child.execFileSync).mockImplementationOnce(() => { throw error; }).mockReturnValueOnce('{}');
  expect(() => githubExec('gh', ['api', '--method', 'PATCH'], options)).toThrow('GitHub rate limit: 0 left, resets 14:33');
  expect(githubExec('gh', ['api', '--method', 'PATCH'], options)).toBe('{}');
});
it('preserves ordinary transport errors and refuses unknown reset evidence without invention', () => {
  for (const stderr of [undefined, 'HTTP 403 forbidden', 'rate limit without HTTP code']) {
    const error = Object.assign(new Error('transport'), { stderr });
    vi.mocked(child.execFileSync).mockImplementationOnce(() => { throw error; });
    expect(() => githubExec('gh', [], options)).toThrow(error);
  }
  vi.mocked(child.spawnSync).mockReturnValueOnce({ status: 1, stderr: 'HTTP 429 rate limit' } as ReturnType<typeof child.spawnSync>);
  core({});
  expect(() => githubSpawn('gh', [], options)).toThrow(new GithubRateLimit('GitHub rate limit: unknown left, resets unknown'));
});
it('sanitizes a read failure and allows the next read to succeed', () => {
  vi.mocked(child.spawnSync).mockReturnValueOnce({ status: 1, stderr: 'HTTP 403 rate limit' } as ReturnType<typeof child.spawnSync>);
  core();
  expect(() => githubSpawn('gh', ['api', 'repos/test'], options)).toThrow(GithubRateLimit);
  expect(githubSpawn('gh', ['api', 'repos/test'], options).status).toBe(0);
});

it('preserves rate-limit identity across domain recovery boundaries', () => {
  const error = new GithubRateLimit('GitHub rate limit: 0 left, resets 14:33');
  expect(() => rethrowGithubRateLimit(error)).toThrow(error);
  expect(rethrowGithubRateLimit(new Error('ordinary failure'))).toBeUndefined();
});

it('counts all GitHub boundaries, reuses only the viewer and resets on the next command', async () => {
  const { withGithubCommand } = await import('../../src/github/github-process.js');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(child.execFileSync).mockReturnValue('{}');
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0 } as ReturnType<typeof child.spawnSync>);
  withGithubCommand(() => {
    githubExec('gh', ['api', 'user'], options);
    githubExec('gh', ['api', 'user'], options);
    githubExec('git', ['status'], options);
    githubExec('gh', ['api', 'repos/test', '--method', 'GET'], options);
    githubExec('gh', ['api', 'repos/test', '--method', 'PATCH'], options);
    githubSpawn('gh', ['pr', 'merge'], options);
    githubSpawn('gh', ['issue', 'close'], options);
    githubSpawn('gh', ['run', 'download'], options);
    githubCore();
  });
  expect(stderr).toHaveBeenLastCalledWith('github calls: 8 (writes 3) · REST 6 · GraphQL 2 · graphql points: 0+unknown\n');
  await withGithubCommand(async () => { await Promise.resolve(); githubExec('gh', ['api', 'user'], options); });
  expect(stderr).toHaveBeenLastCalledWith('github calls: 1 (writes 0) · REST 1 · GraphQL 0 · graphql points: 0\n');
  expect(() => withGithubCommand(() => { throw new Error('refused'); })).toThrow('refused');
  expect(stderr).toHaveBeenLastCalledWith('github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
  await expect(withGithubCommand(() => Promise.reject(new Error('async refusal')))).rejects.toThrow('async refusal');
  expect(stderr).toHaveBeenLastCalledWith('github calls: 0 (writes 0) · REST 0 · GraphQL 0 · graphql points: 0\n');
});

it.each(['503', '500', '502', '504', 'timeout'])('retries transient read %s three times with bounded backoff', code => {
  const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const failure = Object.assign(new Error('private'), { stderr: code === 'timeout' ? 'TLS handshake timeout\nprivate' : `HTTP ${code}\nprivate` });
  vi.mocked(child.execFileSync).mockImplementationOnce(() => { throw failure; }).mockImplementationOnce(() => { throw failure; }).mockReturnValueOnce('ok');
  expect(githubExec('gh', ['api', '--method', 'GET', 'repos/test'], options)).toBe('ok');
  expect(wait.mock.calls.map(call => call[3])).toEqual([10000, 10000, 10000]);
  vi.mocked(child.execFileSync).mockImplementation(() => { throw failure; });
  expect(() => githubExec('gh', ['api', 'repos/test'], options)).toThrow('GitHub temporarily unavailable');
  expect(() => githubExec('gh', ['api', '--method', 'POST', 'repos/test'], options)).toThrow('GitHub temporarily unavailable');
  expect(() => githubExec('git', ['status'], options)).toThrow(failure);
  wait.mockRestore();
});

it.each([
  [886, 1, 4095, 2, 886], [4095, 2, 886, 1, 886], [10, 1, 11, 1, 11], [10, 1, null, 1, null],
])('compares core observations %j at %j and %j at %j to select %j', (first, reset, second, nextReset, expected) => {
  const observation = (remaining: number | null, window: number) => ({ status: remaining === null ? 1 : 0, stdout: JSON.stringify({ resources: { core: { remaining, reset: window, limit: 5000 } } }) }) as ReturnType<typeof child.spawnSync>;
  vi.mocked(child.spawnSync).mockReturnValueOnce(observation(first, reset!)).mockReturnValueOnce(observation(second, nextReset!));
  const result = githubCore();
  if (expected === null) expect(result).toBeNull();
  else expect(result?.remaining).toBe(expected);
});

it('captures REST headers without changing caller bodies and leaves explicit includes intact', () => {
  const raw = 'HTTP/2 200\r\nContent-Type: application/json\r\n\r\n{"ok":true}';
  vi.mocked(child.execFileSync).mockReturnValue(raw);
  expect(githubExec('gh', ['api', 'repos/test'], options)).toBe('{"ok":true}');
  expect(githubExec('gh', ['api', 'repos/test', '--include'], options)).toBe(raw);
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0, stdout: raw } as ReturnType<typeof child.spawnSync>);
  expect(githubSpawn('gh', ['api', 'repos/test'], options).stdout).toBe('{"ok":true}');
});
