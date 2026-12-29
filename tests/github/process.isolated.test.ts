import { randomUUID } from 'node:crypto';
import { withGithubApp } from "../../src/github/accounting.js";
import { changeGithubLimits } from '../../src/github/limits-state.js';
import { githubNativeParallelReads as runParallelReads } from '../../src/github/native.js';
import { parallelGithubReads } from '../../src/github/parallel-read.js';
import { withGithubCommand, commandAccounting } from '../../src/github/accounting.js';
import * as child from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubCore, githubExec, githubSpawn, GithubRateLimit, rethrowGithubRateLimit } from '../../src/github/process.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn(), execFile: vi.fn() }));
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
  const { withGithubCommand } = await import('../../src/github/process.js');
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.mocked(child.execFileSync).mockReturnValue('{}');
  vi.mocked(child.spawnSync).mockReturnValue({ status: 0 } as ReturnType<typeof child.spawnSync>);
  await withGithubCommand(() => {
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

const parallelPaths: [string, string, string] = [
  'repos/org/repo/git/matching-refs/i247/merge-result/',
  `repos/org/repo/commits/${'a'.repeat(40)}`,
  'repos/org/repo/actions/runs/1/attempts/1/jobs?per_page=100',
];

it.each([1, 3, 4])('admits and accounts for %s bounded REST reads while decoding included headers', async count => {
  const paths = Array.from({ length: count }, (_, index) => parallelPaths[index % parallelPaths.length]);
  const replies = paths.map(() => ({ status: 0, stdout: 'HTTP/2 200\r\nX-RateLimit-Remaining: 100\r\n\r\n{}', stderr: '' }));
  vi.mocked(child.execFileSync).mockImplementation(() => {
    expect(changeGithubLimits(state => state.slots.filter(slot => slot.pid === process.pid))).toHaveLength(count);
    return JSON.stringify(replies);
  });
  await withGithubCommand(() => {
    expect(parallelGithubReads(paths)).toEqual(paths.map(() => ({})));
    expect(commandAccounting()).toMatchObject({ rest: count, graphql: 0, writes: 0 });
    expect(changeGithubLimits(state => state.slots.filter(slot => slot.pid === process.pid))).toHaveLength(0);
  });
  expect(child.execFileSync).toHaveBeenCalledWith(process.execPath, [expect.stringContaining('parallel-main.js')], expect.objectContaining({ timeout: 35000, input: JSON.stringify(paths), maxBuffer: 4 * 1024 * 1024 }));
});

it('starts every child before waiting and preserves timeout failures without executing writes', async () => {
  const callbacks: (() => void)[] = [];
  vi.mocked(child.execFile).mockImplementation((...args) => {
    const callback = args.at(-1) as (error: Error | null, stdout: string, stderr: string) => void;
    const failed = callbacks.length === 1;
    callbacks.push(() => callback(failed ? new Error('timeout') : null, '{}', failed ? 'timed out' : ''));
    return {} as ReturnType<typeof child.execFile>;
  });
  const running = runParallelReads(parallelPaths);
  expect(callbacks).toHaveLength(3);
  expect(child.execFile).toHaveBeenCalledTimes(3);
  for (const [index, path] of parallelPaths.entries()) expect(child.execFile).toHaveBeenNthCalledWith(index + 1, 'gh', ['api', '--hostname', 'github.com', path, '--include'], expect.objectContaining({ timeout: 30000, killSignal: 'SIGKILL' }), expect.any(Function));
  callbacks.forEach(complete => complete());
  expect(await running).toEqual([{ status: 0, stdout: '{}', stderr: '' }, { status: 1, stdout: '{}', stderr: 'timed out' }, { status: 0, stdout: '{}', stderr: '' }]);
});

it.each([false, true])('executes the private batch entry only for three permitted read paths (invalid=%s)', async invalid => {
  vi.resetModules();
  vi.doMock('node:fs', () => ({ readFileSync: () => JSON.stringify(invalid ? ['repos/org/repo/issues/8', ...parallelPaths.slice(1)] : parallelPaths) }));
  vi.mocked(child.execFile).mockImplementation((...args) => {
    (args.at(-1) as (error: null, stdout: string, stderr: string) => void)(null, '{}', '');
    return {} as ReturnType<typeof child.execFile>;
  });
  const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    const entry = import('../../src/github/parallel-main.js');
    if (invalid) await expect(entry).rejects.toThrow();
    else { await entry; expect(write).toHaveBeenCalledWith(JSON.stringify(parallelPaths.map(() => ({ status: 0, stdout: '{}', stderr: '' })))); }
  } finally { write.mockRestore(); vi.doUnmock('node:fs'); }
});

it('passes the scoped App credential to the bounded parallel subprocess instead of using personal gh', () => {
  const token = randomUUID();
  vi.mocked(child.execFileSync).mockReturnValue(JSON.stringify([{ status: 0, stdout: '{}', stderr: '' }]));
  expect(withGithubApp({ login: 'fixture[bot]', token }, () => parallelGithubReads([parallelPaths[0]]))).toEqual([{}]);
  expect(vi.mocked(child.execFileSync).mock.lastCall?.[2]?.env).toMatchObject({ GH_HOST: 'github.com', GH_TOKEN: token });
});
