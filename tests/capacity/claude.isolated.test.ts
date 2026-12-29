import { randomUUID } from 'node:crypto';
import * as ownerNativeQuotaFixture from '../fixtures/native-quota-fixture.js';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as ownerCapacityClaude from '../../src/capacity/claude.js';

it.each([
  [401, 'provider_unauthorized'],
  [403, 'provider_forbidden'],
  [429, 'provider_rate_limited'],
  [302, 'provider_error'],
  [undefined, 'provider_error'],
] as const)('keeps Claude HTTP status %s unknown without following redirects', async (status, expectedReason) => {
  ownerNativeQuotaFixture.nativeState.httpReply.status = status;
  const result = await ownerCapacityClaude.collectClaude();
  expect(result.quota.reason).toBe(expectedReason);
  expect(ownerNativeQuotaFixture.nativeState.get).toHaveBeenCalledOnce();
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
});

it.each([
  ['timeout', 'timeout'],
  ['oversize', 'output_limit'],
  ['stream', 'network_error'],
  ['connection', 'network_error'],
] as const)('bounds Claude HTTP %s failures', async (failure, expectedReason) => {
  ownerNativeQuotaFixture.nativeState.httpReply.never = failure === 'timeout' || failure === 'connection';
  ownerNativeQuotaFixture.nativeState.httpReply.body = 'PRIVATE'.repeat(10000);
  ownerNativeQuotaFixture.nativeState.httpReply.error = failure === 'stream';
  const result = ownerCapacityClaude.collectClaude();
  if (failure === 'connection') ownerNativeQuotaFixture.nativeState.request.emit('error', new Error('PRIVATE'));
  await vi.advanceTimersByTimeAsync(10000);
  expect((await result).quota.reason).toBe(expectedReason);
});

const unavailableCredentials = ['bad-json', 'schema', 'empty', 'directory', 'symlink'] as const;
it.each([
  ...unavailableCredentials.map(failure => [failure, 'credentials_unavailable'] as const),
  ['expired', 'token_expired'],
  ['changed', 'credential_changed'],
  ['changed-invalid', 'credential_changed'],
  ['oversize', 'output_limit'],
] as const)('rejects Claude credentials: %s', async (failure, expectedReason) => {
  if (failure === 'bad-json') writeFileSync(ownerNativeQuotaFixture.nativeState.credentialPath, '{PRIVATE');
  if (failure === 'schema') writeFileSync(ownerNativeQuotaFixture.nativeState.credentialPath, '{}');
  if (failure === 'empty') ownerNativeQuotaFixture.credential('');
  if (failure === 'expired') ownerNativeQuotaFixture.credential(ownerNativeQuotaFixture.nativeState.accessToken, ownerNativeQuotaFixture.now + 30000);
  if (failure === 'oversize') writeFileSync(ownerNativeQuotaFixture.nativeState.credentialPath, 'PRIVATE'.repeat(10000));
  if (failure === 'directory') { rmSync(ownerNativeQuotaFixture.nativeState.credentialPath); mkdirSync(ownerNativeQuotaFixture.nativeState.credentialPath); }
  if (failure === 'symlink') { rmSync(ownerNativeQuotaFixture.nativeState.credentialPath); symlinkSync(join(ownerNativeQuotaFixture.nativeState.directory, 'missing'), ownerNativeQuotaFixture.nativeState.credentialPath); }
  if (failure.startsWith('changed')) ownerNativeQuotaFixture.nativeState.httpReply.beforeResponse = () => {
    if (failure === 'changed') ownerNativeQuotaFixture.credential(randomUUID()); else rmSync(ownerNativeQuotaFixture.nativeState.credentialPath);
  };
  expect((await ownerCapacityClaude.collectClaude()).quota.reason).toBe(expectedReason);
});

it.each(['{PRIVATE', '{}', '{"five_hour":{"utilization":"PRIVATE"}}'])('rejects malformed Claude usage %s', async body => {
  ownerNativeQuotaFixture.nativeState.httpReply.body = body;
  expect((await ownerCapacityClaude.collectClaude()).quota.reason).toBe(body === '{PRIVATE' ? 'invalid_response' : 'schema_mismatch');
});

it('supports flat null windows, fractional rounding, expiry and a HOME credential path', async () => {
  ownerNativeQuotaFixture.useHomeCredentials('relative-ignored');
  writeFileSync(ownerNativeQuotaFixture.nativeState.credentialPath, JSON.stringify({ claudeAiOauth: { accessToken: ownerNativeQuotaFixture.nativeState.accessToken } }));
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ limits: [], five_hour: null, seven_day: { utilization: 99.9, resets_at: null } });
  expect((await ownerCapacityClaude.collectClaude()).quota.pools[0].windows[0]).toMatchObject({ used_percent: 99, remaining_percent: 1, window_minutes: 10080 });
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ limits: [
    { kind: 'session', percent: 100.4, resets_at: ownerNativeQuotaFixture.reset },
    { kind: 'weekly_all', percent: 50, resets_at: new Date(ownerNativeQuotaFixture.now).toISOString() },
    { kind: 'weekly_scoped', percent: 5, resets_at: ownerNativeQuotaFixture.reset },
  ], five_hour: { utilization: 90, resets_at: ownerNativeQuotaFixture.reset } });
  expect((await ownerCapacityClaude.collectClaude()).quota.pools.flatMap(pool => pool.windows)).toMatchObject([
    { state: 'exhausted', used_percent: 100 }, { state: 'expired_window', remaining_percent: null }, { window_minutes: 10080, used_percent: 5 },
  ]);
});

it('keeps Claude scoped and account-wide windows separate and handles optional limit groups', async () => {
  ownerNativeQuotaFixture.useHomeCredentials('');
  ownerNativeQuotaFixture.credential();
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ limits: [
    { kind: 'weekly_scoped', percent: 1100, resets_at: Date.parse(ownerNativeQuotaFixture.reset) / 1000 },
    { kind: 'other', group: 'session', percent: -5 },
    { kind: 'other_week', group: 'weekly', percent: 40 },
    { kind: 'unknown_window', percent: 30 },
    { kind: 'ignored', percent: null },
  ] });
  const pools = (await ownerCapacityClaude.collectClaude()).quota.pools;
  expect(pools).toHaveLength(2);
  expect(pools[0].windows).toMatchObject([
    { window_minutes: 300, used_percent: 0, resets_at: null }, { window_minutes: 10080 }, { window_minutes: null },
  ]);
  expect(pools[1].windows[0]).toMatchObject({ window_minutes: 10080, used_percent: 1000 });
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ limits: [{ kind: 'weekly_scoped', percent: 50 }] });
  expect((await ownerCapacityClaude.collectClaude()).quota.pools).toHaveLength(1);
});

it('supports flat scoped keys and rejects excessive account windows', async () => {
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, seven_day_sonnet: { utilization: 4, resets_at: ownerNativeQuotaFixture.reset }, ignored: 'PRIVATE' });
  expect((await ownerCapacityClaude.collectClaude()).quota.pools[0].windows).toMatchObject([{ window_minutes: 300 }, { window_minutes: 10080 }]);
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ limits: Array.from({ length: 9 }, () => ({ kind: 'session', percent: 5 })) });
  expect((await ownerCapacityClaude.collectClaude()).quota.reason).toBe('schema_mismatch');
});

it('retains Claude quota on 429, but fences two users in the same organization and permanent authorization failures', async () => {
  const accountPath = join(ownerNativeQuotaFixture.nativeState.directory, '.claude.json');
  const organizationUuid = '00000000-0000-4000-8000-000000000001';
  writeFileSync(accountPath, JSON.stringify({ oauthAccount: { organizationUuid, accountUuid: 'user-a' } }));
  const success = await ownerCapacityClaude.collectClaude();
  const path = join(ownerNativeQuotaFixture.nativeState.directory, 'cache', 'i247', 'capacity', 'claude.json');
  const saved = readFileSync(path, 'utf8');
  vi.setSystemTime(ownerNativeQuotaFixture.now + 10000); ownerNativeQuotaFixture.nativeState.httpReply.status = 429;
  expect((await ownerCapacityClaude.collectClaude()).quota).toMatchObject({ status: 'unknown', reason: 'provider_rate_limited', freshness: 'last_known', age_seconds: 10, observed_at: success.quota.observed_at, pools: success.quota.pools });
  expect(readFileSync(path, 'utf8')).toBe(saved);
  writeFileSync(accountPath, JSON.stringify({ oauthAccount: { organizationUuid, accountUuid: 'user-b' } }));
  ownerNativeQuotaFixture.credential(randomUUID());
  expect((await ownerCapacityClaude.collectClaude()).quota).toMatchObject({ reason: 'provider_rate_limited', observed_at: null, freshness: null, pools: [] });
  vi.setSystemTime(ownerNativeQuotaFixture.now + 70000);
  ownerNativeQuotaFixture.credential(ownerNativeQuotaFixture.nativeState.accessToken, ownerNativeQuotaFixture.now + 200000); ownerNativeQuotaFixture.nativeState.httpReply.status = 401;
  expect((await ownerCapacityClaude.collectClaude()).quota).toMatchObject({ reason: 'provider_unauthorized', observed_at: null });
});

it.each([429, 200, 'network'])('rejects Claude account changes during HTTP %s before consulting or replacing history', async status => {
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ five_hour: { utilization: 37 } });
  await ownerCapacityClaude.collectClaude();
  const path = join(ownerNativeQuotaFixture.nativeState.directory, 'cache', 'i247', 'capacity', 'claude.json');
  const original = readFileSync(path, 'utf8');
  ownerNativeQuotaFixture.nativeState.httpReply.status = typeof status === 'number' ? status : 200;
  ownerNativeQuotaFixture.nativeState.httpReply.error = status === 'network';
  ownerNativeQuotaFixture.nativeState.httpReply.beforeResponse = () => ownerNativeQuotaFixture.credential(randomUUID());
  const result = await ownerCapacityClaude.collectClaude();
  expect(result.quota).toMatchObject({ status: 'unknown', reason: 'credential_changed', freshness: null, observed_at: null, pools: [] });
  expect(readFileSync(path, 'utf8')).toBe(original);
});

it('does not re-poll Claude during signalled backoff after restart, retaining last-known age', async () => {
  await ownerCapacityClaude.collectClaude();
  ownerNativeQuotaFixture.nativeState.httpReply.status = 429;
  ownerNativeQuotaFixture.nativeState.httpReply.headers = { 'retry-after': '10' };
  expect((await ownerCapacityClaude.collectClaude()).quota.reason).toBe('provider_rate_limited');
  vi.resetModules();
  const restarted = await import('../../src/capacity/claude.js');
  vi.setSystemTime(ownerNativeQuotaFixture.now + 9999);
  expect((await restarted.collectClaude()).quota).toMatchObject({ status: 'unknown', reason: 'rate_limit_backoff', freshness: 'last_known', age_seconds: 9 });
  expect(ownerNativeQuotaFixture.nativeState.get).toHaveBeenCalledTimes(2);
  vi.setSystemTime(ownerNativeQuotaFixture.now + 10000);
  ownerNativeQuotaFixture.nativeState.httpReply.status = 200;
  expect((await restarted.collectClaude()).quota.status).toBe('available');
  expect(ownerNativeQuotaFixture.nativeState.get).toHaveBeenCalledTimes(3);
});

it.each([
  [{ type: 'account_disabled' }, 'account_disabled'],
  [{ message: 'Your account has been deactivated.' }, 'account_disabled'],
  [{ message: 'PRIVATE other problem' }, 'provider_forbidden'],
  [undefined, 'provider_forbidden'],
  ['unstructured response', 'provider_forbidden'],
])('keeps a disabled account distinct from generic authorization failures', async (error, reason) => {
  ownerNativeQuotaFixture.nativeState.httpReply.status = 403;
  ownerNativeQuotaFixture.nativeState.httpReply.body = typeof error === 'string' ? error : JSON.stringify({ error });
  expect((await ownerCapacityClaude.collectClaude()).quota.reason).toBe(reason);
});
