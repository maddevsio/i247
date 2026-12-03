import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { githubLimitsDirectory, changeGithubLimits } from '../../src/github/github-limits-state.js';
import { requestAdmission } from '../../src/github/github-limits-policy.js';
import { withGithubRequest } from '../../src/github/github-limits.js';
import { githubRequest } from '../../src/github/github-request.js';
import { githubRefusal, refusalDelay } from '../../src/github/github-limit-response.js';

const read = githubRequest(['api', 'graphql']);
const write = githubRequest(['api', 'graphql'], JSON.stringify({ query: 'mutation{write}' }));
const rest = githubRequest(['api', 'repos/example']);
const quota = githubRequest(['api', 'rate_limit']);
const statePath = () => join(githubLimitsDirectory(), 'state.json');
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('retains spacing and retry-after across independent module instances and explicit retries', async () => {
  let now = 1000000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const wait = vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, delay) => { now += delay!; return 'timed-out'; });
  const action = vi.fn(() => '{}');
  withGithubRequest(write, 1000, action);
  const restarted = await reloadLimits();
  restarted(write, 1000, action);
  expect(wait).toHaveBeenCalledWith(expect.any(Int32Array), 0, 0, 1000);
  expect(() => restarted(read, 1000, () => 'HTTP/2 403\r\nRetry-After: 7\r\n\r\n{}')).toThrow('after 7s');
  const retry = await reloadLimits();
  retry(read, 1000, action);
  expect(wait).toHaveBeenLastCalledWith(expect.any(Int32Array), 0, 0, 7000);
  expect(action).toHaveBeenCalledTimes(3);
  expect(fs.readFileSync(statePath(), 'utf8')).not.toMatch(/query|token|repository|Retry-After/);
});

it('leaves transient retry timing to the read policy, preserves rate penalties and never replays effects', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000000);
  const effect = vi.fn(() => { throw Object.assign(new Error('timeout'), { stderr: 'HTTP 504' }); });
  expect(() => withGithubRequest(read, 1000, effect)).toThrow('timeout');
  expect(effect).toHaveBeenCalledOnce();
  expect(changeGithubLimits(state => state.retryAfter)).toBe(0);
  const failure = Object.assign(new Error('REST limited'), { stderr: 'HTTP 429 rate limit' });
  expect(() => withGithubRequest(rest, 1000, () => { throw failure; })).toThrow(failure);
  expect(changeGithubLimits(state => state.backoff)).toBe(120000);
  expect(withGithubRequest(rest, 1000, () => ({ status: 0 }))).toEqual({ status: 0 });
  expect(changeGithubLimits(state => state.backoff)).toBe(60000);
});

it('does not let a stale in-flight success clear a newer cooldown', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000000);
  withGithubRequest(read, 1000, () => {
    changeGithubLimits(state => { state.retryAfter = 2000000; state.backoff = 240000; });
    return '{}';
  });
  expect(changeGithubLimits(state => [state.retryAfter, state.backoff])).toEqual([2000000, 240000]);
});

it('refuses shared concurrency, uncertain write leases and cooldown before effects including quota observation', () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000000);
  changeGithubLimits(state => { state.slots = Array.from({ length: 100 }, (_, i) => ({ id: String(i), pid: process.pid, until: 2000000, mutation: false })); });
  const action = vi.fn<() => void>();
  expect(() => withGithubRequest(read, 1000, action)).toThrow('concurrency');
  expect(action).not.toHaveBeenCalled();
  changeGithubLimits(state => { state.slots = [{ id: 'uncertain', pid: 99999999, until: 2000000, mutation: true }]; });
  expect(() => withGithubRequest(write, 1000, action)).toThrow('cooldown');
  changeGithubLimits(state => { state.slots = []; state.retryAfter = 2000000; });
  expect(() => changeGithubLimits(state => requestAdmission(state, read, 1000000, 1000))).toThrow('cooldown');
  expect(() => changeGithubLimits(state => requestAdmission(state, quota, 1000000, 1000))).toThrow('cooldown');
});

it('reaps expired dead leases but retains live owners and refuses uncertain liveness errors', () => {
  changeGithubLimits(state => { state.slots = [process.pid, 99999999].map(pid => ({ id: String(pid), pid, until: 0, mutation: false })); });
  withGithubRequest(read, 1000, () => '{}');
  expect(changeGithubLimits(state => state.slots.map(slot => slot.pid))).toEqual([process.pid]);
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); });
  expect(() => withGithubRequest(read, 1000, () => '{}')).toThrow('denied');
  kill.mockRestore();
});

it.each([['REST', 900], ['GraphQL', 2000]] as const)('enforces the %s secondary minute budget and retires old read charges', (transport, count) => {
  changeGithubLimits(state => { state.history = Array.from({ length: count }, () => ({ at: 1000000, graphql: transport === 'GraphQL', mutation: false })); });
  const request = transport === 'GraphQL' ? read : rest;
  expect(() => changeGithubLimits(state => requestAdmission(state, request, 1000000, 1000))).toThrow('cooldown');
  expect(changeGithubLimits(state => requestAdmission(state, request, 1060000, 1000))).toMatchObject({ mutation: false });
});

it('charges mutations five points, bounds hourly content and expires old write history', () => {
  changeGithubLimits(state => { state.history = Array.from({ length: 400 }, () => ({ at: 1000000, graphql: true, mutation: true })); });
  expect(() => changeGithubLimits(state => requestAdmission(state, write, 1000000, 1000))).toThrow('cooldown');
  changeGithubLimits(state => { state.history = Array.from({ length: 500 }, () => ({ at: 1000000, graphql: true, mutation: true })); });
  expect(() => changeGithubLimits(state => requestAdmission(state, write, 1100000, 1000))).toThrow('cooldown');
  expect(changeGithubLimits(state => requestAdmission(state, write, 4600000, 1000))).toMatchObject({ mutation: true });
});

it('uses a credential-free default cache path and refuses corrupt or inaccessible persistent state', () => {
  const original = process.env.XDG_CACHE_HOME;
  vi.stubEnv('HOME', original);
  delete process.env.XDG_CACHE_HOME;
  expect(githubLimitsDirectory()).toBe(join(homedir(), '.cache/i247/github-requests'));
  process.env.XDG_CACHE_HOME = original;
  const valid = changeGithubLimits(state => {
    state.nextMutationAt = 1;
    return structuredClone(state);
  });
  const invalid = [null, { ...valid, version: 2 }, { ...valid, backoff: -1 }, { ...valid, retryAfter: 'later' }, { ...valid, slots: null },
    ...[{ id: 1 }, { pid: -1 }, { until: -1 }, { mutation: 'yes' }].map(changes => ({ ...valid, slots: [{ id: 'id', pid: 1, until: 0, mutation: false, ...changes }] })),
    { ...valid, history: null }, ...[{ at: -1 }, { graphql: 1 }, { mutation: 1 }].map(changes => ({ ...valid, history: [{ at: 0, graphql: false, mutation: false, ...changes }] }))];
  for (const value of invalid) {
    fs.writeFileSync(statePath(), JSON.stringify(value));
    expect(() => changeGithubLimits(() => {})).toThrow('state invalid');
  }
  fs.writeFileSync(statePath(), 'bad json');
  expect(() => changeGithubLimits(() => {})).toThrow('state unavailable');
});

it('interprets envelope errors and retry/reset headers without matching issue body prose', () => {
  expect(githubRefusal('{"body":"secondary rate limit"}', rest, false).rate).toBe(false);
  expect(githubRefusal('HTTP/2 200\r\nX-RateLimit-Remaining: 99\r\n\r\n{}', read, false).rate).toBe(false);
  expect(githubRefusal('HTTP/2 403\r\nX-RateLimit-Remaining: 0\r\n\r\n{}', read, false).rate).toBe(true);
  expect(githubRefusal(null, read, true).success).toBe(false);
  expect(refusalDelay('Retry-After: Fri, 13 Nov 2026 00:00:07 GMT', 60000, Date.parse('2026-11-13T00:00:00Z'))).toBe(7000);
  expect(refusalDelay('Retry-After: nonsense', 60000, 0)).toBe(60000);
  expect(refusalDelay('Retry-After: 0', 60000, 0)).toBe(1000);
  expect(refusalDelay('X-RateLimit-Remaining: 0\r\nX-RateLimit-Reset: 7', 60000, 0)).toBe(7000);
  expect(githubRequest(['workflow', 'run']).mutation).toBe(true);
  expect(githubRequest(['api', 'graphql'], 'mutation{write}').mutation).toBe(true);
});

async function reloadLimits() {
  vi.resetModules();
  return (await import('../../src/github/github-limits.js')).withGithubRequest;
}

it.each([
  ['HTTP/2 429\r\nRetry-After: 7\r\n\r\n{}', false],
  [{ status: 1, stdout: 'HTTP/2 403\r\nRetry-After: 7\r\n\r\n{"message":"secondary rate limit"}' }, true],
])('preserves REST cooldown before subsequent quota reads for %j', (value, failed) => {
  let now = 1000000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, delay) => { now += delay!; return 'timed-out'; });
  if (failed) expect(() => withGithubRequest(rest, 1000, () => throwExternalFailure(value))).toThrow();
  else withGithubRequest(rest, 1000, () => value);
  const next = vi.fn(() => now);
  expect(withGithubRequest(quota, 1000, next)).toBe(1007000);
  expect(next).toHaveBeenCalledOnce();
});

it('recognizes secondary-limit envelopes and bare 429 without interpreting issue prose', () => {
  expect(githubRefusal('HTTP/2 403\r\n\r\n{"message":"secondary rate limit"}', rest, false).rate).toBe(true);
  expect(githubRefusal('HTTP/2 429\r\n\r\n{}', rest, false).rate).toBe(true);
  expect(githubRefusal('HTTP/2 200\r\n\r\n[]\nHTTP/2 429\r\nRetry-After: 7\r\n\r\n{}', rest, false)).toMatchObject({ rate: true, header: 'HTTP/2 429\r\nRetry-After: 7' });
  expect(githubRefusal('HTTP/2 403\r\n\r\n{"message":"Forbidden"}', rest, false).rate).toBe(false);
});

it('persists a service Retry-After deadline across commands without treating it as a GraphQL quota error', () => {
  let now = 1000000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(Atomics, 'wait').mockImplementation((_a, _i, _v, delay) => { now += delay!; return 'timed-out'; });
  withGithubRequest(read, 1000, () => 'HTTP/2 503\r\nRetry-After: 9\r\n\r\n{}');
  expect(withGithubRequest(rest, 1000, () => now)).toBe(1009000);
});

it('reads rate-limit signals even when other response entries are malformed', () => {
  const payload = '{"errors":[null,42,{"message":7},{"message":"secondary rate limit"}]}';
  expect(githubRefusal(payload, read, false).rate).toBe(true);
  expect(githubRefusal('HTTP/2 403\r\n\r\n{"errors":{},"message":7}', rest, false).rate).toBe(false);
});
