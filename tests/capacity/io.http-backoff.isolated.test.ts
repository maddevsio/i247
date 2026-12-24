import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { quotaSandbox, resetQuotaSandbox, mockQuotaHttp } from '../fixtures/quota-fixture.js';
import { readQuotaJson, readQuotaUsage } from '../../src/capacity/io.js';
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

it.each([
  [401, '{}', 'provider_unauthorized'],
  [403, '{"error":{"type":"account_disabled"}}', 'account_disabled'],
  [403, '{"error":{"message":"Your account has been deactivated"}}', 'account_disabled'],
  [403, '{}', 'provider_forbidden'],
  [403, 'invalid', 'provider_forbidden'],
  [200, 'invalid', 'invalid_response'],
  [200, 'x'.repeat(65537), 'output_limit'],
])('returns sanitized failures from Claude usage HTTP %s', async (status, body, reason) => {
  const http = mockQuotaHttp(body);
  http.reply.status = status;
  await expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow(reason);
});

it('destroys the Claude usage request when the response errors or times out', async () => {
  const http = mockQuotaHttp('{}');
  http.reply.error = true;
  await expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow('network_error');
  http.reply.error = false;
  http.reply.never = true;
  const failure = expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow('timeout');
  await vi.advanceTimersByTimeAsync(10000);
  await failure;
});

it('refuses non-regular and oversized local reset metadata', () => {
  const folder = join(directory, 'credentials');
  mkdirSync(folder);
  expect(() => readQuotaJson(folder)).toThrow('credentials_unavailable');
  const file = join(folder, 'oversized.json');
  writeFileSync(file, 'x'.repeat(65537));
  expect(() => readQuotaJson(file)).toThrow('output_limit');
});

it('sanitizes raw connection failures before the Claude response', async () => {
  const http = mockQuotaHttp('{}');
  http.reply.never = true;
  const result = expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow('network_error');
  http.request.emit('error', new Error('private network data'));
  await result;
});

it('treats an absent Claude HTTP status as unavailable', async () => {
  const http = mockQuotaHttp('{}');
  http.reply.status = undefined;
  await expect(readQuotaUsage('claude', 'PRIVATE')).rejects.toThrow('provider_error');
});
