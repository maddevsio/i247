import { withReadOnlyCapacity } from '../../src/capacity/capacity-observation-mode.js';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { providerBackoff, providerDelay } from '../../src/capacity/capacity-backoff.js';
import { quotaSandbox, resetQuotaSandbox } from '../fixtures/quota-fixture.js';

let directory: string;
beforeEach(() => { directory = quotaSandbox(1000000); });
afterEach(() => { resetQuotaSandbox(directory); });
it('shares private cooldown across restarts, fences credentials/providers, and admits at the deadline', async () => {
  providerBackoff('claude', 'PRIVATE');
  providerBackoff('claude', 'PRIVATE', 7000);
  providerBackoff('claude', 'PRIVATE', 1000);
  vi.resetModules();
  const restarted = await import('../../src/capacity/capacity-backoff.js');
  expect(() => restarted.providerBackoff('claude', 'PRIVATE')).toThrow('rate_limit_backoff');
  providerBackoff('claude', 'OTHER'); providerBackoff('kimi', 'PRIVATE');
  const folder = join(directory, 'cache/i247/provider-backoff');
  const path = join(folder, readdirSync(folder).find(name => name.endsWith('.json'))!);
  expect(readFileSync(path, 'utf8')).toBe('1007000');
  vi.setSystemTime(1007000); providerBackoff('claude', 'PRIVATE');
  for (const invalid of ['"bad"', '-1', '1e309', '{']) {
    writeFileSync(path, invalid);
    expect(() => providerBackoff('claude', 'PRIVATE')).toThrow('rate_limit_backoff');
  }
});
it('honours seconds, dates and reset epochs, using the latest valid signal', () => {
  expect(providerDelay({ 'retry-after': '7' })).toBe(7000);
  expect(providerDelay({ 'retry-after': new Date(1008000).toUTCString() })).toBe(8000);
  expect(providerDelay({ 'retry-after': '7', 'x-ratelimit-reset': '1010' })).toBe(10000);
  for (const retry of ['0', '-1', 'invalid']) expect(providerDelay({ 'retry-after': retry })).toBe(60000);
  expect(providerDelay({}, 0)).toBe(60000);
});
it.each(['', undefined, 'relative'])('uses HOME when cache root is %s', configured => {
  vi.stubEnv('XDG_CACHE_HOME', configured);
  providerBackoff('claude', 'PRIVATE', 1000);
  expect(() => providerBackoff('claude', 'PRIVATE')).toThrow('rate_limit_backoff');
});

it('reads a prior cooldown in preview without creating or extending the provider record', () => {
  const folder = join(directory, 'cache/i247/provider-backoff');
  const preview = (delay?: number) => withReadOnlyCapacity(() => providerBackoff('claude', 'PRIVATE', delay));
  preview();
  preview(9000);
  expect(existsSync(folder)).toBe(false);
  providerBackoff('claude', 'PRIVATE', 1000);
  expect(() => preview()).toThrow('rate_limit_backoff');
  preview(9000);
  vi.setSystemTime(1001000);
  expect(() => preview()).not.toThrow();
  expect(readdirSync(folder)).toHaveLength(1);
});
