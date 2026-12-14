import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as ownerNativeQuotaFixture from '../fixtures/native-quota-fixture.js';
import * as processes from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as ownerCapacityNative from '../../src/capacity/native.js';
import * as ownerCapacitySchema from '../../src/capacity/schema.js';

it('collects both subscriptions without Fleet, retaining credits and separate windows but no secrets', async () => {
  for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) vi.stubEnv(key, 'inherited');
  vi.stubEnv('CAPACITY_TEST_ENV', 'preserved');
  const original = readFileSync(ownerNativeQuotaFixture.nativeState.credentialPath, 'utf8');
  const result = await ownerCapacityNative.builtinCapacity();
  expect(result).toMatchObject({ source: 'builtin', status: 'available', cached: false, products: [
    { product: 'codex', quota: { status: 'available', observed_at: new Date(ownerNativeQuotaFixture.now).toISOString(), ordinary_usage_allowed: true, pools: [{ credits: { has_credits: true, unlimited: false }, windows: [{ remaining_percent: 75, state: 'open' }] }] } },
    { product: 'claude', quota: { status: 'available', pools: [{ windows: [{ window_minutes: 300, used_percent: 5 }, { window_minutes: 10080, used_percent: 20 }] }] } },
    { product: 'opencode', quota: { status: 'unknown', reason: 'credentials_unavailable' } },
    { product: 'kimi', quota: { status: 'unknown' } },
  ] });
  expect(ownerCapacitySchema.capacityResultSchema.parse(result)).toEqual(result);
  const env = vi.mocked(processes.spawn).mock.calls[0][2]!.env!;
  expect(env.CAPACITY_TEST_ENV).toBe('preserved');
  for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) { expect(env).not.toHaveProperty(key); expect(process.env[key]).toBe('inherited'); }
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(ownerNativeQuotaFixture.nativeState.sent).toEqual([
    { method: 'initialize', id: 0, params: { clientInfo: { name: 'project_24_7_capacity', version: '1' } } },
    { method: 'initialized', params: {} }, { method: 'account/read', id: 1, params: { refreshToken: false } },
    { method: 'account/rateLimits/read', id: 2, params: { excludeResetCreditDetails: false } },
    { method: 'account/read', id: 3, params: { refreshToken: false } },
  ]);
  expect(ownerNativeQuotaFixture.nativeState.child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
  expect(ownerNativeQuotaFixture.nativeState.get).toHaveBeenCalledWith('https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1', expect.objectContaining({ headers: asymmetric.objectContaining({ authorization: 'Bearer PRIVATE_TOKEN' }) }), expect.any(Function));
  expect(readFileSync(ownerNativeQuotaFixture.nativeState.credentialPath, 'utf8')).toBe(original);
});

it('reports all missing observations as unknown and retries on the next call', async () => {
  ownerNativeQuotaFixture.nativeState.reply = () => ownerNativeQuotaFixture.nativeState.child.emit('error', Object.assign(new Error('PRIVATE'), { code: 'ENOENT' }));
  rmSync(ownerNativeQuotaFixture.nativeState.credentialPath);
  const result = await ownerCapacityNative.builtinCapacity();
  expect(result.status).toBe('unknown');
  expect(result.products[0].quota.reason).toBe('cli_not_found');
  expect(result.products[1].quota.reason).toBe('credentials_unavailable');
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect((await ownerCapacityNative.builtinCapacity()).cached).toBe(false);
  expect(processes.spawn).toHaveBeenCalledTimes(2);
});

it('observes only providers referenced by the selected configuration', async () => {
  const snapshot = await ownerCapacityNative.builtinCapacity(undefined, new Set(['claude', 'unobserved']));
  expect(snapshot.products.map(entry => entry.product)).toEqual(['claude']);
  expect(ownerNativeQuotaFixture.nativeState.get).toHaveBeenCalledOnce();
  expect(processes.spawn).not.toHaveBeenCalled();
});
