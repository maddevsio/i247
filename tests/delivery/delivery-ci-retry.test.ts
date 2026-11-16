import { GithubTransient } from '../../src/github/github-process.js';
import { observeWithRetry } from '../../src/delivery/delivery-ci-retry.js';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); });

it('returns an available observation without re-reading', async () => {
  let reads = 0;
  const retries: string[] = [];
  await expect(observeWithRetry(() => ({ status: 'available', reason: '' }), () => { reads++; return { status: 'reread', reason: '' }; },
    () => false, () => '', reason => retries.push(reason), Date.now() + 10000)).resolves.toEqual({ status: 'available', reason: '' });
  expect(reads).toBe(0); expect(retries).toEqual([]);
});

it('re-reads the exact previous observation with bounded backoff instead of restarting discovery', async () => {
  vi.useFakeTimers();
  const retries: string[] = [];
  let reads = 0;
  const seen: Array<{ status: string; reason: string; run?: { id: number } } | undefined> = [];
  const pending = observeWithRetry(() => ({ status: 'unavailable', reason: 'incomplete', run: { id: 42 } }),
    last => { reads++; seen.push(last); return { status: 'success', reason: '', run: last!.run }; },
    value => value.status === 'unavailable', value => value.reason, reason => retries.push(reason), Date.now() + 30000);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ status: 'success', reason: '', run: { id: 42 } });
  expect(reads).toBe(1); expect(seen[0]).toMatchObject({ status: 'unavailable', run: { id: 42 } });
  expect(retries).toEqual(['incomplete']);
});

it('retries transient GitHub errors only through exact re-reads and refuses the final failure', async () => {
  vi.useFakeTimers();
  const retries: string[] = [];
  let reads = 0;
  const pending = observeWithRetry(() => { throw new GithubTransient('getaddrinfo EAI_AGAIN'); },
    () => { reads++; throw new GithubTransient('getaddrinfo EAI_AGAIN'); },
    () => false, () => '', reason => retries.push(reason), Date.now() + 30000);
  const assertion = expect(pending).rejects.toThrow('getaddrinfo EAI_AGAIN');
  await vi.runAllTimersAsync();
  await assertion;
  expect(reads).toBe(1); expect(retries).toHaveLength(2);
});

it('propagates non-transient failures without another observation', async () => {
  await expect(observeWithRetry(() => { throw new Error('boom'); }, () => { throw new Error('unused'); },
    () => false, () => '', () => {}, Date.now() + 10000)).rejects.toThrow('boom');
});

it('returns the last unavailable observation after the bound', async () => {
  vi.useFakeTimers();
  const retries: string[] = [];
  const pending = observeWithRetry(() => ({ status: 'unavailable', reason: 'still down' }), () => ({ status: 'unavailable', reason: 'still down' }),
    value => value.status === 'unavailable', value => value.reason, reason => retries.push(reason), Date.now() + 30000);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ status: 'unavailable', reason: 'wait_timeout' });
  expect(retries).toEqual(['still down', 'still down']);
});

it.each([{ budget: 2000, retries: ['mid_wait_transient'] }, { budget: 1000, retries: [] }])(
  'never starts an exact re-read after the original deadline expires ($budget ms)', async ({ budget, retries: expected }) => {
    vi.useFakeTimers();
    let rereads = 0;
    const retries: string[] = [];
    const deadline = Date.now() + budget;
    const pending = observeWithRetry(() => {
      vi.setSystemTime(Date.now() + 1000);
      return { status: 'unavailable', reason: budget === 2000 ? 'mid_wait_transient' : 'expired' };
    }, () => { rereads++; return { status: 'success', reason: '' }; }, value => value.status === 'unavailable',
    value => value.reason, reason => retries.push(reason), deadline);
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toEqual({ status: 'unavailable', reason: 'wait_timeout' });
    expect(rereads).toBe(0); expect(retries).toEqual(expected);
  });

it('retains a transient read failure that consumes the original budget without starting recovery', async () => {
  vi.useFakeTimers();
  const failure = new GithubTransient('getaddrinfo EAI_AGAIN');
  const reread = vi.fn();
  const retry = vi.fn();
  const deadline = Date.now() + 1000;
  await expect(observeWithRetry(() => {
    vi.setSystemTime(deadline);
    throw failure;
  }, reread, () => false, () => '', retry, deadline)).rejects.toBe(failure);
  expect(reread).not.toHaveBeenCalled();
  expect(retry).not.toHaveBeenCalled();
  expect(Date.now()).toBe(deadline);
});
