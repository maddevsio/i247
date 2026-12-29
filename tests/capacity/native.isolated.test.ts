import { randomUUID } from 'node:crypto';
import { z } from 'zod';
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
  expect(JSON.stringify(result)).not.toContain(ownerNativeQuotaFixture.nativeState.accessToken);
  expect(ownerNativeQuotaFixture.nativeState.sent).toEqual([
    { method: 'initialize', id: 0, params: { clientInfo: { name: 'project_24_7_capacity', version: '1' } } },
    { method: 'initialized', params: {} }, { method: 'account/read', id: 1, params: { refreshToken: false } },
    { method: 'account/rateLimits/read', id: 2, params: { excludeResetCreditDetails: false } },
    { method: 'account/read', id: 3, params: { refreshToken: false } },
  ]);
  expect(ownerNativeQuotaFixture.nativeState.child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
  expect(ownerNativeQuotaFixture.nativeState.get).toHaveBeenCalledWith('https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1', expect.objectContaining({ headers: asymmetric.objectContaining({ authorization: `Bearer ${ownerNativeQuotaFixture.nativeState.accessToken}` }) }), expect.any(Function));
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
  expect(JSON.stringify(result)).not.toContain(ownerNativeQuotaFixture.nativeState.accessToken);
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
  const kimiAccess = randomUUID();
  writeFileSync(join(kimi, 'kimi-code.json'), JSON.stringify({ access_token: kimiAccess, expires_at: null }));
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
    expect(result).toMatch(new RegExp(`  ${provider} · .*% left · credits .* · banked resets unknown · snapshot 0 s ago · refreshed`));
  }
  expect(result).not.toContain('PRIVATE');
  expect(result).not.toContain(kimiAccess);
  expect(orca).not.toHaveBeenCalled();
  expect(t3).not.toHaveBeenCalled();
  rmSync(join(kimi, 'kimi-code.json'));
  const partial: string[] = [];
  await runCli(['sense', '--sensor', 'capacity', '--native', '--config', path], value => partial.push(value));
  expect(partial.join('')).toMatch(/claude · [^\n]*% left[^]*kimi · credentials_unavailable/);
  expect(github.githubCore).toHaveBeenCalledTimes(2);
});

const senseSnapshot = z.object({ sensors: z.array(z.object({ data: ownerCapacitySchema.capacityResultSchema })) });
const nativeCommands = [
  ['sense', '--sensor', 'capacity'],
  ['capacity', '--role', 'coordinator', '--session', 'reader'],
];
const creditCases = [
  { raw: { hasCredits: true, unlimited: false, balance: 120 }, text: '120', count: 2 },
  { raw: { hasCredits: true, balance: 0 }, text: '0', count: 0 },
  { raw: { hasCredits: true }, text: 'available', count: undefined },
  { raw: { unlimited: true }, text: 'unlimited', count: undefined },
  { raw: { hasCredits: false }, text: 'none', count: undefined },
  { raw: {}, text: 'unknown', count: undefined },
];

const nativeCreditCases = creditCases.flatMap(credit => nativeCommands.map(args => ({ ...credit, args, command: args[0] })));
it.each(nativeCreditCases)('$command reports native credits $text and the separate reset bank', async ({ raw, text, count, args }) => {
  const path = nativeConfig(configuration());
  const { reset, window } = ownerNativeQuotaFixture;
  const expiry = '2026-12-31T22:00:00.000Z';
  const noWindow = count === 0;
  const rateLimits = { primary: noWindow ? null : window, credits: raw };
  const credits = count === 2 ? [{ status: 'available', expiresAt: Date.parse(expiry) / 1000 }] : [];
  const rateLimitResetCredits = count === undefined ? undefined : { availableCount: count, credits };
  replyWithLimits({ rateLimits, rateLimitResetCredits });
  const rendered = await readNative(args, path);
  expect(rendered).toContain(`credits ${text} · banked resets ${count ?? 'unknown'}${count === 2 ? ' (expires 12-31)' : ''}`);
  const row: unknown = JSON.parse(await readNative(args, path, 'json'));
  const snapshot = args[0] === 'sense' ? senseSnapshot.parse(row).sensors[0].data : ownerCapacitySchema.capacityResultSchema.parse(row);
  const quota = snapshot.products.find(entry => entry.product === 'codex')!.quota;
  expect(quota.resets).toEqual(count === undefined ? null : { available_count: count, expires_at: count === 2 ? [expiry] : [] });
  expect(quota.pools[0].credits).toEqual({ has_credits: raw.hasCredits ?? null, unlimited: raw.unlimited ?? null, balance: raw.balance ?? null });
  expect(quota.pools[0].windows).toMatchObject(noWindow ? [] : [{ resets_at: new Date(reset).toISOString(), remaining_percent: 75 }]);
});

const nativeRemedyCases = (['credits', 'notify', 'reset', 'retained'] as const)
  .flatMap(choice => nativeCommands.map(args => ({ choice, args, command: args[0] })));

it.each(nativeRemedyCases)('$command keeps native pools distinct under $choice', async ({ choice, args }) => {
  const config = configuration();
  const onThreshold = choice === 'retained' ? ['credits', 'notify'] as const : [choice];
  config.capacity.throttle = { providers: { codex: { spendCredits: false, onThreshold: [...onThreshold],
    windows: [{ windowMinutes: 300, thresholds: [{ id: 'session', belowPercent: 10, recoverPercent: 15, strategy: 'notify' }] }],
  } }, github: {} };
  const { window, now, nativeState } = ownerNativeQuotaFixture;
  const rateLimits = { primary: { ...window, usedPercent: 100 }, credits: { hasCredits: true, balance: 120 } };
  replyWithLimits({ rateLimits, rateLimitsByLimitId: { codex: rateLimits, other: { credits: { hasCredits: false } } },
    rateLimitResetCredits: { availableCount: 2 } });
  const path = nativeConfig(config);
  if (choice === 'retained') {
    await readNative(args, path);
    vi.setSystemTime(now + config.policy.capacityFreshMs + 1000);
    nativeState.reply = request => request.method === 'account/rateLimits/read'
      ? ownerNativeQuotaFixture.message({ id: 2, error: { message: 'temporary failure' } }) : ownerNativeQuotaFixture.codexReply(request);
  }
  const rendered = await readNative(args, path);
  expect(rendered).toContain(choice === 'retained'
    ? 'credits 120 (last known) · pool 2 · credits none (last known) · banked resets 2 (last known)'
    : 'pool 1 · 5h 0% left · credits 120 · pool 2 · credits none · banked resets 2');
  expect(rendered.includes('Throttling: continue configured profile on credits')).toBe(choice === 'credits');
  expect(rendered.includes('Throttling: reset planned')).toBe(choice === 'reset');
  expect(new Set(nativeState.sent.map(request => request.method))).toEqual(new Set(['initialize', 'initialized', 'account/read', 'account/rateLimits/read']));
});

it('preserves native reset banks without ordinary windows', async () => {
  const expiry = '2026-12-31T22:00:00.000Z';
  replyWithLimits({ rateLimits: {}, rateLimitResetCredits: {
    credits: [{ status: 'available', expiresAt: Date.parse(expiry) / 1000 }],
  } });
  ownerNativeQuotaFixture.nativeState.httpReply.body = JSON.stringify({ cedar_ember: { eligible: true, grants: [] } });
  const path = nativeConfig(configuration());
  const snapshot = ownerCapacitySchema.capacityResultSchema.parse(JSON.parse(await readNative(nativeCommands[1], path, 'json')));
  expect(snapshot.products.find(row => row.product === 'codex')?.quota).toMatchObject({
    status: 'available', pools: [{ windows: [] }], resets: { available_count: null, expires_at: [expiry] },
  });
  expect(snapshot.products.find(row => row.product === 'claude')?.quota).toMatchObject({
    status: 'available', pools: [], resets: { available_count: 0, expires_at: [] },
  });
  expect(await readNative(nativeCommands[0], path)).toContain('claude · credits unknown · banked resets 0');
});

function replyWithLimits(result: object) {
  ownerNativeQuotaFixture.nativeState.reply = request => request.method === 'account/rateLimits/read'
    ? ownerNativeQuotaFixture.message({ id: 2, result }) : ownerNativeQuotaFixture.codexReply(request);
}

function nativeConfig(config: ReturnType<typeof configuration>) {
  vi.spyOn(github, 'githubExec').mockReturnValue(JSON.stringify({ total_count: 0, workflow_runs: [] }));
  vi.spyOn(github, 'githubCore').mockReturnValue(null);
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(null);
  const path = join(ownerNativeQuotaFixture.nativeState.directory, 'capacity.yaml');
  writeFileSync(path, JSON.stringify(config));
  return path;
}

async function readNative(args: string[], path: string, format = 'text') {
  const output: string[] = [];
  await runCli([...args, '--native', '--config', path, '--format', format], value => output.push(value));
  return output.join('');
}
