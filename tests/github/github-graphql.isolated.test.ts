import { execFileSync, spawnSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawnSync: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
async function client() {
  vi.resetModules();
  let now = 100000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const wait = vi.spyOn(Atomics, 'wait').mockImplementation((_array, _index, _value, delay) => { now += delay!; return 'timed-out'; });
  const execute = vi.mocked(execFileSync).mockReset().mockReturnValue('{"data":{}}');
  return { ...await import('../../src/github/github-graphql.js'), wait, execute };
}
it('observes the independent GraphQL bucket and leaves unavailable quota unknown', async () => {
  const { githubGraphqlQuota } = await client();
  vi.mocked(spawnSync).mockReturnValue({ status: 0, stdout: JSON.stringify({ resources: { graphql: { remaining: 42, limit: 5000, reset: 0 } } }) } as ReturnType<typeof spawnSync>);
  expect(githubGraphqlQuota()).toEqual({ remaining: 42, limit: 5000, resets_at: '1970-01-01T00:00:00.000Z' });
  vi.mocked(spawnSync).mockReturnValue({ status: 1 } as ReturnType<typeof spawnSync>);
  expect(githubGraphqlQuota()).toBeNull();
});
it('serializes mutation starts with at least one second spacing while reads need no mutation spacing', async () => {
  const { githubGraphqlRequest: request, wait, execute } = await client();
  request('mutation{first}', {}); request('query{read}', {}); request(' mutation{second}', {});
  expect(wait).toHaveBeenCalledExactlyOnceWith(expect.any(Int32Array), 0, 0, 1000);
  expect(execute).toHaveBeenCalledTimes(3);
});
it('honours Retry-After on HTTP secondary limits and never replays an uncertain write', async () => {
  const { githubGraphqlRequest: request, wait, execute } = await client();
  execute.mockImplementationOnce(() => { throw Object.assign(new Error('limit'), { stdout: 'HTTP/2 403\r\nRetry-After: 7\r\n\r\n{}', stderr: 'secondary rate limit' }); });
  expect(() => request('mutation{first}', {})).toThrow('after 7s');
  expect(execute).toHaveBeenCalledTimes(1);
  execute.mockReturnValue('HTTP/2 200\r\nContent-Type: application/json\r\n\r\n{"data":{"ok":true}}');
  expect(request('mutation{retry}', {})).toEqual({ ok: true });
  expect(wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 0, 7000);
});
it('backs off increasingly on repeated secondary responses, including HTTP-success GraphQL errors', async () => {
  const { githubGraphqlRequest: request, wait, execute } = await client();
  execute.mockReturnValue(JSON.stringify({ errors: [{ type: 'RATE_LIMITED' }] }));
  expect(() => request('mutation{first}', {})).toThrow('after 60s');
  expect(() => request('query{second}', {})).toThrow('after 120s');
  execute.mockReturnValue(JSON.stringify({ errors: [{ message: 'secondary rate limit' }] }));
  expect(() => request('query{third}', {})).toThrow('after 240s');
  expect(wait.mock.calls.map(call => call[3])).toEqual(Array(18).fill(10000));
});
it('propagates ordinary transport failures and partial errors without interpreting them as limits', async () => {
  const { githubGraphqlRequest: request, execute } = await client();
  execute.mockImplementationOnce(() => { throw new Error('offline'); });
  expect(() => request('query{read}', {})).toThrow('offline');
  for (const error of [{ message: 'invalid field' }, {}]) {
    execute.mockReturnValue(JSON.stringify({ errors: [error] }));
    expect(() => request('query{read}', {})).toThrow('GitHub GraphQL request failed');
  }
});

it('does not invent zero cost after a malformed charged response', async () => {
  const { githubGraphqlRequest: request, execute } = await client();
  execute.mockReturnValue('invalid JSON');
  expect(() => request('query{viewer{login}}', {})).toThrow('charged cost unknown');
});

it('exposes only successful response headers to an invocation-local observer', async () => {
  const { githubGraphqlRequest: request, execute } = await client();
  const observe = vi.fn();
  const headers = 'HTTP/2 200\r\nX-OAuth-Scopes: repo, workflow\r\n\r\n';
  execute.mockReturnValue(headers + '{"data":{"ok":true}}');
  expect(request('query{viewer{login}}', {}, observe)).toEqual({ ok: true });
  expect(observe).toHaveBeenCalledExactlyOnceWith(headers);
  execute.mockReturnValue(headers + '{"errors":[{"message":"invalid"}]}');
  expect(() => request('query{viewer{login}}', {}, observe)).toThrow('GitHub GraphQL request failed');
  expect(observe).toHaveBeenCalledTimes(1);
});
