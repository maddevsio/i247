import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { throwExternalFailure } from '../fixtures/input/external-failure.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import * as ownerNativeQuotaFixture from '../fixtures/native-quota-fixture.js';
import * as processes from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { codexQuota, collectCodex } from '../../src/capacity/codex.js';
import { readCodexLimits } from '../../src/capacity/codex-session.js';

it.each(['EACCES', 'ENOENT'])('bounds Codex startup failures %s', async code => {
  ownerNativeQuotaFixture.nativeState.reply = () => ownerNativeQuotaFixture.nativeState.child.emit('error', Object.assign(new Error('PRIVATE'), { code }));
  await expect(readCodexLimits()).rejects.toMatchObject({ reason: code === 'ENOENT' ? 'cli_not_found' : 'exec_failed' });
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
  const result = expect(readCodexLimits()).rejects.toMatchObject({ reason: expectedReason });
  await vi.advanceTimersByTimeAsync(10000);
  await result;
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
  await expect(readCodexLimits()).rejects.toMatchObject({ reason: expectedReason });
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
  expect((await readCodexLimits()).limits).toEqual(ownerNativeQuotaFixture.limits);
  expect(ownerNativeQuotaFixture.nativeState.sent).toContainEqual({ id: 'server', error: { code: -32601, message: 'method not found' } });
});

it.each([
  {}, { rateLimits: {} }, { rateLimits: ownerNativeQuotaFixture.limits.rateLimits, rateLimitsByLimitId: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [String(i), ownerNativeQuotaFixture.limits.rateLimits])) },
])('rejects unusable Codex limits without exposing raw output %j', async raw => {
  ownerNativeQuotaFixture.nativeState.reply = value => value.method === 'account/rateLimits/read' ? ownerNativeQuotaFixture.message({ id: 2, result: raw }) : ownerNativeQuotaFixture.codexReply(value);
  expect(() => codexQuota(raw)).toThrow();
});

it('normalizes Codex multi-pool, optional and expired windows without duplicate primary pools', async () => {
  const main = { primary: { usedPercent: 100 }, secondary: { usedPercent: 80, windowDurationMins: 10080, resetsAt: ownerNativeQuotaFixture.now / 1000 }, credits: {} };
  const raw = { rateLimits: main, rateLimitsByLimitId: { main, other: { primary: ownerNativeQuotaFixture.window } } };
  ownerNativeQuotaFixture.nativeState.reply = value => value.method === 'account/rateLimits/read' ? ownerNativeQuotaFixture.message({ id: 2, result: raw }) : ownerNativeQuotaFixture.codexReply(value);
  const quota = codexQuota((await readCodexLimits()).limits);
  expect(quota.pools).toHaveLength(2);
  expect(quota.pools[0]).toMatchObject({ credits: { has_credits: null, unlimited: null }, windows: [
    { state: 'exhausted', used_percent: 100, remaining_percent: 0, resets_at: null, window_minutes: null },
    { state: 'expired_window', used_percent: null, remaining_percent: null },
  ] });
  expect(quota.pools[1].credits).toBeNull();
  expect(quota.ordinary_usage_allowed).toBeNull();
});

it('keeps an arbitrary CLI startup rejection sanitized by the quota reason decoder', async () => {
  vi.mocked(processes.spawn).mockImplementationOnce(() => throwExternalFailure(undefined));
  await expect(readCodexLimits()).rejects.toBeUndefined();
});

it('starts Codex from HOME with minimal PATH without requiring a shell', async () => {
  const home = ownerNativeQuotaFixture.nativeState.directory;
  vi.stubEnv('HOME', home);
  vi.stubEnv('PATH', home + '/minimal');
  mkdirSync(home + '/.local/bin', { recursive: true });
  writeFileSync(home + '/.local/bin/codex', '', { mode: 0o755 });
  expect((await readCodexLimits()).limits).toEqual(ownerNativeQuotaFixture.limits);
  expect(processes.spawn).toHaveBeenCalledWith(home + '/.local/bin/codex', ['app-server', '--listen', 'stdio://'], expect.objectContaining({ env: asymmetric.objectContaining({ PATH: asymmetric.stringContaining(home + '/minimal') }) }));
});

it('refuses a Codex reset read when the account changes before consumption', async () => {
  ownerNativeQuotaFixture.nativeState.reply = value => value.id === 3
    ? ownerNativeQuotaFixture.message({ id: 3, result: { account: { type: 'chatgpt', email: 'PRIVATE_B' } } })
    : ownerNativeQuotaFixture.codexReply(value);
  const consume = vi.fn(() => 'controlled-reset');
  await expect(readCodexLimits(consume)).rejects.toMatchObject({ reason: 'credential_changed' });
  expect(consume).not.toHaveBeenCalled();
});

it('retains the same signed-in Codex account after the quota RPC fails', async () => {
  const { nativeState, codexReply, message } = ownerNativeQuotaFixture;
  const first = await collectCodex();
  nativeState.reply = value => {
    if (value.method === 'account/rateLimits/read') message({ id: 2, error: { code: 429 } });
    else codexReply(value);
  };
  expect((await collectCodex()).quota).toMatchObject({
    freshness: 'last_known', observed_at: first.quota.observed_at, reason: 'rpc_error',
  });
});
