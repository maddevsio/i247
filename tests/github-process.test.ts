import * as child from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubCore, githubExec, githubSpawn, GithubRateLimit, rethrowGithubRateLimit } from '../src/github-process.js';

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
  expect(child.spawnSync).toHaveBeenCalledWith('gh', ['api', '--hostname', 'github.com', 'rate_limit'], expect.objectContaining({ timeout: 30000 }));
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
