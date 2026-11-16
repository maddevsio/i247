import { GithubTransient } from '../../src/github/github-process.js';
import { observeWithRetry } from '../../src/delivery/delivery-ci-retry.js';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); });

it('returns an available observation without re-reading', async () => {
  let reads = 0;
  const retries: string[] = [];
  await expect(observeWithRetry(() => 'ok', () => { reads++; return 'reread'; }, () => false, () => '', reason => retries.push(reason))).resolves.toBe('ok');
  expect(reads).toBe(0); expect(retries).toEqual([]);
});

it('re-reads the exact previous observation with bounded backoff instead of restarting discovery', async () => {
  vi.useFakeTimers();
  const retries: string[] = [];
  let reads = 0;
  const seen: Array<{ status: string; reason: string; run?: { id: number } } | undefined> = [];
  const pending = observeWithRetry(() => ({ status: 'unavailable', reason: 'incomplete', run: { id: 42 } }),
    last => { reads++; seen.push(last); return { status: 'success', reason: '', run: last!.run }; },
    value => value.status === 'unavailable', value => value.reason, reason => retries.push(reason));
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
    () => false, () => '', reason => retries.push(reason));
  const assertion = expect(pending).rejects.toThrow('getaddrinfo EAI_AGAIN');
  await vi.runAllTimersAsync();
  await assertion;
  expect(reads).toBe(2); expect(retries).toHaveLength(2);
});

it('propagates non-transient failures without another observation', async () => {
  await expect(observeWithRetry(() => { throw new Error('boom'); }, () => { throw new Error('unused'); },
    () => false, () => '', () => {})).rejects.toThrow('boom');
});

it('returns the last unavailable observation after the bound', async () => {
  vi.useFakeTimers();
  const retries: string[] = [];
  const pending = observeWithRetry(() => ({ status: 'unavailable', reason: 'still down' }), () => ({ status: 'unavailable', reason: 'still down' }),
    value => value.status === 'unavailable', value => value.reason, reason => retries.push(reason));
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toEqual({ status: 'unavailable', reason: 'still down' });
  expect(retries).toEqual(['still down', 'still down']);
});
