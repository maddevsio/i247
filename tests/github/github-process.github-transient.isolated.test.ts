import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { githubExec } from '../../src/github/github-process.js';
import { githubGraphqlRequest } from '../../src/github/github-graphql.js';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());

it.each(['query{viewer{login}}', 'mutation{write}'])('honours transient Retry-After without replaying mutations: %s', query => {
  const execute = vi.mocked(execFileSync);
  const failure = Object.assign(new Error('private'), { stdout: 'HTTP/2 503\r\nRetry-After: 7\r\n\r\n{}' });
  execute.mockImplementationOnce(() => { throw failure; }).mockReturnValue('{"data":{}}');
  const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  if (query.startsWith('mutation')) {
    expect(() => githubGraphqlRequest(query, {})).toThrow('retry the same command');
    expect(execute).toHaveBeenCalledTimes(1);
  } else {
    expect(githubGraphqlRequest(query, {})).toEqual({});
    expect(wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 0, 7000);
  }
  expect(githubGraphqlRequest(query, {})).toEqual({});
  execute.mockClear();
});

it('refuses a long server delay instead of sleeping beyond the bounded read policy', () => {
  const response = 'HTTP/2 503\r\nRetry-After: 90\r\n\r\n{}';
  const failure = Object.assign(new Error('HTTP 503'), { stdout: response });
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw failure; });
  expect(() => githubExec('gh', ['api', 'repos/test'], { encoding: 'utf8' })).toThrow('after 90s');
});

it.each(['getaddrinfo EAI_AGAIN api.github.com', 'getaddrinfo ENOTFOUND api.github.com', 'Could not resolve host: api.github.com'])(
  'treats DNS resolution failure as a transient read and retries within the bound: %s', message => {
    const failure = Object.assign(new Error('private'), { stderr: message });
    vi.mocked(execFileSync).mockImplementationOnce(() => { throw failure; }).mockReturnValue('{"ok":true}');
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
    expect(githubExec('gh', ['api', 'repos/test'], { encoding: 'utf8' })).toBe('{"ok":true}');
    expect(wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 0, 10000);
    expect(vi.mocked(execFileSync)).toHaveBeenCalledTimes(2);
  });
