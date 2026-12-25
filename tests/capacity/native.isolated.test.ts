import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as ownerNativeQuotaFixture from '../fixtures/native-quota-fixture.js';
import * as processes from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { configuration } from '../fixtures/fixture.js';
import { runCli } from '../../src/cli/cli.js';
import * as github from '../../src/github/process.js';
import * as graphql from '../../src/github/graphql.js';
import * as orcaUsage from '../../src/ade/orca/provider-usage.js';
import * as t3Usage from '../../src/ade/t3/provider-usage.js';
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

it('reads all four native collectors through the capacity sensor without probing an ADE', async () => {
  const { nativeState, reset } = ownerNativeQuotaFixture;
  vi.spyOn(github, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  const orca = vi.spyOn(orcaUsage, 'readOrcaProviderUsage');
  const t3 = vi.spyOn(t3Usage, 'readT3ProviderUsage');
  const config = configuration();
  const path = join(nativeState.directory, 'capacity.yaml');
  writeFileSync(path, JSON.stringify(config));
  const opencode = join(nativeState.directory, 'data', 'opencode');
  mkdirSync(opencode, { recursive: true });
  writeFileSync(join(opencode, 'auth.json'), JSON.stringify({ 'opencode-go': { type: 'api', key: 'PRIVATE_GO' } }));
  const kimi = join(nativeState.directory, '.kimi-code', 'credentials');
  mkdirSync(kimi, { recursive: true });
  writeFileSync(join(kimi, 'kimi-code.json'), JSON.stringify({ access_token: 'PRIVATE_KIMI', expires_at: null }));
  const window = { percent: 15, status: 'ok', resetsAt: reset };
  nativeState.httpReply.body = JSON.stringify({
    five_hour: { utilization: 5, resets_at: reset },
    usage: { rolling: window, weekly: window, monthly: window },
    usages: { limit_5h: { used_ratio: 0.25, reset_time: reset } },
  });
  const output: string[] = [];
  await runCli(['sense', '--sensor', 'capacity', '--native', '--refresh', '--config', path], value => output.push(value));
  const result = output.join('');
  expect(result).toContain('source: native (explicit)');
  for (const provider of ['codex', 'claude', 'opencode', 'kimi']) {
    expect(result).toMatch(new RegExp(`  ${provider} · .*% left · snapshot 0 s ago · refreshed`));
  }
  expect(result).not.toContain('PRIVATE');
  expect(orca).not.toHaveBeenCalled();
  expect(t3).not.toHaveBeenCalled();
  rmSync(join(kimi, 'kimi-code.json'));
  const partial: string[] = [];
  await runCli(['sense', '--sensor', 'capacity', '--native', '--config', path], value => partial.push(value));
  expect(partial.join('')).toMatch(/claude · [^\n]*% left[^]*kimi · credentials_unavailable/);
  expect(github.githubCore).toHaveBeenCalledTimes(2);
});
