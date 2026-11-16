import { GithubTransient } from '../../src/github/github-process.js';
import { observeWithRetry } from '../../src/delivery/delivery-ci-retry.js';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); });

it('returns an available observation without waiting', async () => {
  let calls = 0;
  const retries: string[] = [];
  await expect(observeWithRetry(() => { calls++; return 'ok'; }, () => false, () => '', reason => retries.push(reason))).resolves.toBe('ok');
  expect(calls).toBe(1); expect(retries).toEqual([]);
});

it('re-reads an unavailable observation with bounded backoff', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const retries: string[] = [];
  const pending = observeWithRetry(() => (++calls === 1 ? { status: 'unavailable', reason: 'incomplete' } : { status: 'success', reason: '' }),
    value => value.status === 'unavailable', value => value.reason, reason => retries.push(reason));
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ status: 'success', reason: '' });
  expect(calls).toBe(2); expect(retries).toEqual(['incomplete']);
});

it('retries transient GitHub errors and refuses the final failure', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const retries: string[] = [];
  const pending = observeWithRetry(() => { calls++; throw new GithubTransient('getaddrinfo EAI_AGAIN'); },
    () => false, () => '', reason => retries.push(reason));
  const assertion = expect(pending).rejects.toThrow('getaddrinfo EAI_AGAIN');
  await vi.runAllTimersAsync();
  await assertion;
  expect(calls).toBe(3); expect(retries).toHaveLength(2);
});

it('propagates non-transient failures without another observation', async () => {
  await expect(observeWithRetry(() => { throw new Error('boom'); }, () => false, () => '', () => {})).rejects.toThrow('boom');
});

it('returns the last unavailable observation after the bound', async () => {
  vi.useFakeTimers();
  const retries: string[] = [];
  const pending = observeWithRetry(() => ({ status: 'unavailable', reason: 'still down' }), value => value.status === 'unavailable',
    value => value.reason, reason => retries.push(reason));
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ status: 'unavailable', reason: 'still down' });
  expect(retries).toEqual(['still down', 'still down']);
});
