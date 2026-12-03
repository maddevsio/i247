import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as ownerNativeQuotaFixture from '../fixtures/native-quota-fixture.js';
import * as processes from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerCapacityCodex from '../../src/capacity/capacity-codex.js';

it.each(['EACCES', 'ENOENT'])('bounds Codex startup failures %s', async code => {
  ownerNativeQuotaFixture.nativeState.reply = () => ownerNativeQuotaFixture.nativeState.child.emit('error', Object.assign(new Error('PRIVATE'), { code }));
  expect((await ownerCapacityCodex.collectCodex()).quota.reason).toBe(code === 'ENOENT' ? 'cli_not_found' : 'exec_failed');
});

it.each([
  ['stdin', 'protocol_error'],
  ['exit', 'protocol_error'],
  ['timeout', 'timeout'],
  ['oversize', 'output_limit'],
  ['invalid', 'protocol_error'],
  ['rpc', 'rpc_error'],
  ['init', 'protocol_error'],
] as const)('cleans up Codex on %s', async (failure, expectedReason) => {
  ownerNativeQuotaFixture.nativeState.reply = () => {
    if (failure === 'stdin') ownerNativeQuotaFixture.nativeState.child.stdin.emit('error', new Error('PRIVATE'));
    if (failure === 'exit') ownerNativeQuotaFixture.nativeState.child.emit('exit', 1);
    if (failure === 'oversize') ownerNativeQuotaFixture.nativeState.child.stdout.write('PRIVATE'.repeat(10000));
    if (failure === 'invalid') ownerNativeQuotaFixture.nativeState.child.stdout.write('{PRIVATE\n');
    if (failure === 'rpc') ownerNativeQuotaFixture.message({ id: 0, error: { message: 'PRIVATE' } });
    if (failure === 'init') ownerNativeQuotaFixture.message({ id: 0, result: null });
  };
  const result = ownerCapacityCodex.collectCodex();
  await vi.advanceTimersByTimeAsync(10000);
  expect((await result).quota.reason).toBe(expectedReason);
  expect(ownerNativeQuotaFixture.nativeState.child.kill).toHaveBeenCalledOnce();
  ownerNativeQuotaFixture.nativeState.child.emit('exit', 0);
  expect(ownerNativeQuotaFixture.nativeState.child.kill).toHaveBeenCalledOnce();
});

it.each([
  [null, 'not_logged_in'],
  [{ type: 'apiKey' }, 'api_key_auth_no_subscription_quota'],
  ['PRIVATE', 'protocol_error'],
] as const)('handles non-subscription and invalid account results %j', async (account, expectedReason) => {
  ownerNativeQuotaFixture.nativeState.reply = value => value.method === 'account/read' ? ownerNativeQuotaFixture.message({ id: 1, result: { account } }) : ownerNativeQuotaFixture.codexReply(value);
  expect((await ownerCapacityCodex.collectCodex()).quota.reason).toBe(expectedReason);
});

it('ignores notifications and foreign IDs, rejects server requests, and parses split response lines', async () => {
  ownerNativeQuotaFixture.nativeState.reply = value => {
    if (value.method === 'initialize') {
      ownerNativeQuotaFixture.message({ method: 'notice', params: { private: 'PRIVATE' } });
      ownerNativeQuotaFixture.message({ method: 'account/chatgptAuthTokens/refresh', id: 'server' });
      ownerNativeQuotaFixture.message({ id: 90, result: {} });
      ownerNativeQuotaFixture.nativeState.child.stdout.write('{"id":0,'); ownerNativeQuotaFixture.nativeState.child.stdout.write('"result":{}}\n');
    } else ownerNativeQuotaFixture.codexReply(value);
  };
  expect((await ownerCapacityCodex.collectCodex()).quota.status).toBe('available');
  expect(ownerNativeQuotaFixture.nativeState.sent).toContainEqual({ id: 'server', error: { code: -32601, message: 'method not found' } });
});

it.each([
  {}, { rateLimits: {} }, { rateLimits: ownerNativeQuotaFixture.limits.rateLimits, rateLimitsByLimitId: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [String(i), ownerNativeQuotaFixture.limits.rateLimits])) },
])('rejects unusable Codex limits without exposing raw output %j', async raw => {
  ownerNativeQuotaFixture.nativeState.reply = value => value.method === 'account/rateLimits/read' ? ownerNativeQuotaFixture.message({ id: 2, result: raw }) : ownerNativeQuotaFixture.codexReply(value);
  expect((await ownerCapacityCodex.collectCodex()).quota.reason).toBe('schema_mismatch');
});

it('normalizes Codex multi-pool, optional and expired windows without duplicate primary pools', async () => {
  const main = { primary: { usedPercent: 100 }, secondary: { usedPercent: 80, windowDurationMins: 10080, resetsAt: ownerNativeQuotaFixture.now / 1000 }, credits: {} };
  const raw = { rateLimits: main, rateLimitsByLimitId: { main, other: { primary: ownerNativeQuotaFixture.window } } };
  ownerNativeQuotaFixture.nativeState.reply = value => value.method === 'account/rateLimits/read' ? ownerNativeQuotaFixture.message({ id: 2, result: raw }) : ownerNativeQuotaFixture.codexReply(value);
  const quota = (await ownerCapacityCodex.collectCodex()).quota;
  expect(quota.pools).toHaveLength(2);
  expect(quota.pools[0]).toMatchObject({ credits: { has_credits: null, unlimited: null }, windows: [
    { state: 'exhausted', used_percent: 100, remaining_percent: 0, resets_at: null, window_minutes: null },
    { state: 'expired_window', used_percent: null, remaining_percent: null },
  ] });
  expect(quota.pools[1].credits).toBeNull();
  expect(quota.ordinary_usage_allowed).toBeNull();
});

it('retains Codex observations on a later rate-limit RPC failure only after confirming the same account', async () => {
  await ownerCapacityCodex.collectCodex();
  ownerNativeQuotaFixture.nativeState.reply = value => value.method === 'account/rateLimits/read' ? ownerNativeQuotaFixture.message({ id: 2, error: { message: 'PRIVATE' } }) : ownerNativeQuotaFixture.codexReply(value);
  expect((await ownerCapacityCodex.collectCodex()).quota).toMatchObject({ status: 'unknown', reason: 'rpc_error', freshness: 'last_known', age_seconds: 0 });
  const before = ownerNativeQuotaFixture.nativeState.sent.filter(value => value.method === 'account/rateLimits/read').length;
  expect((await ownerCapacityCodex.collectCodex()).quota).toMatchObject({ reason: 'rate_limit_backoff', freshness: 'last_known' });
  expect(ownerNativeQuotaFixture.nativeState.sent.filter(value => value.method === 'account/rateLimits/read')).toHaveLength(before);
  vi.setSystemTime(ownerNativeQuotaFixture.now + 60000);
  ownerNativeQuotaFixture.nativeState.reply = ownerNativeQuotaFixture.codexReply;
  expect((await ownerCapacityCodex.collectCodex()).quota.status).toBe('available');
});

it('keeps an arbitrary CLI startup rejection sanitized', async () => {
  vi.mocked(processes.spawn).mockImplementationOnce(() => throwExternalFailure(undefined));
  expect((await ownerCapacityCodex.collectCodex()).quota.reason).toBe('schema_mismatch');
});

it.each(['changed', 'verify-error'])('rejects Codex %s after a rate-limit failure without previous-account windows', async kind => {
  await ownerCapacityCodex.collectCodex();
  ownerNativeQuotaFixture.nativeState.reply = value => {
    if (value.method === 'account/rateLimits/read') ownerNativeQuotaFixture.message({ id: 2, error: { message: 'PRIVATE' } });
    else if (value.id === 3) ownerNativeQuotaFixture.message(kind === 'changed' ? { id: 3, result: { account: { type: 'chatgpt', email: 'PRIVATE_B' } } } : { id: 3, error: {} });
    else ownerNativeQuotaFixture.codexReply(value);
  };
  expect((await ownerCapacityCodex.collectCodex()).quota).toMatchObject({ reason: kind === 'changed' ? 'credential_changed' : 'rpc_error', observed_at: null, pools: [] });
});

it('starts Codex from HOME with minimal PATH without requiring a shell', async () => {
  const home = ownerNativeQuotaFixture.nativeState.directory;
  vi.stubEnv('HOME', home);
  vi.stubEnv('PATH', home + '/minimal');
  mkdirSync(home + '/.local/bin', { recursive: true });
  writeFileSync(home + '/.local/bin/codex', '', { mode: 0o755 });
  expect((await ownerCapacityCodex.collectCodex()).quota.status).toBe('available');
  expect(processes.spawn).toHaveBeenCalledWith(home + '/.local/bin/codex', ['app-server', '--listen', 'stdio://'], expect.objectContaining({ env: asymmetric.objectContaining({ PATH: asymmetric.stringContaining(home + '/minimal') }) }));
});
