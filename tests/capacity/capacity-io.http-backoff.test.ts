import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { quotaSandbox, resetQuotaSandbox, mockQuotaHttp } from '../fixtures/quota-fixture.js';
import { readQuotaUsage } from '../../src/capacity/capacity-io.js';
vi.mock('node:https', { spy: true });
let directory: string;
beforeEach(() => { directory = quotaSandbox(1000000); });
afterEach(() => { resetQuotaSandbox(directory); });
it.each(['claude', 'opencode', 'kimi'] as const)('honours %s reset headers across calls without replaying the GET', async provider => {
  const http = mockQuotaHttp('{}');
  http.reply.status = 429;
  http.reply.headers = { 'x-ratelimit-reset': '1010' };
  await expect(readQuotaUsage(provider, 'PRIVATE')).rejects.toThrow('provider_rate_limited');
  expect(() => readQuotaUsage(provider, 'PRIVATE')).toThrow('rate_limit_backoff');
  expect(http.get).toHaveBeenCalledOnce();
  vi.setSystemTime(1010000); http.reply.status = 200;
  await expect(readQuotaUsage(provider, 'PRIVATE')).resolves.toEqual({});
});

it('also honours Retry-After on service errors', async () => {
  const http = mockQuotaHttp('{}');
  http.reply.status = 503; http.reply.headers = { 'retry-after': '10' };
  await expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow('provider_error');
  expect(() => readQuotaUsage('claude', 'PRIVATE')).toThrow('rate_limit_backoff');
});

it('fails closed if the cooldown cannot be persisted after a provider refusal', async () => {
  const http = mockQuotaHttp('{}'); http.reply.status = 429;
  http.reply.beforeResponse = () => {
    const folder = join(directory, 'cache/i247/provider-backoff');
    rmSync(folder, { recursive: true }); writeFileSync(folder, 'blocked');
  };
  await expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow('rate_limit_backoff');
});
