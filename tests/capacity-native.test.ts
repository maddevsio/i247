import * as processes from 'node:child_process';
import * as https from 'node:https';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import { capacityResultSchema } from '../src/capacity-schema.js';
import { mockQuotaHttp, quotaSandbox, resetQuotaSandbox } from './quota-fixture.js';
import { builtinCapacity } from '../src/capacity-native.js';
import { collectCodex } from '../src/capacity-codex.js';
import { collectClaude } from '../src/capacity-claude.js';

vi.mock('node:child_process', { spy: true });
vi.mock('node:https', { spy: true });
const now = Date.parse('2026-11-11T12:00:00Z');
const reset = '2026-11-11T14:00:00Z';
const window = { usedPercent: 25, windowDurationMins: 300, resetsAt: Date.parse(reset) / 1000 };
const limits = { rateLimits: { primary: window, secondary: null, credits: { hasCredits: true, unlimited: false } }, ordinaryUsageAllowed: true };
let directory: string;
let credentialPath: string;
let child: EventEmitter & { stdout: PassThrough; stdin: Writable; kill: ReturnType<typeof vi.fn> };
let sent: Record<string, unknown>[];
let reply: (message: Record<string, unknown>) => unknown;
let httpReply: { status: number | undefined; body: string; error?: boolean; never?: boolean; beforeResponse?: () => void };
let request: EventEmitter & { destroy: ReturnType<typeof vi.fn> };
let get: MockInstance<typeof https.get>;

function message(value: unknown) { child.stdout.write(JSON.stringify(value) + '\n'); }
function credential(token = 'PRIVATE_TOKEN', expiresAt: number | undefined = now + 60000) {
  writeFileSync(credentialPath, JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt }, private: 'PRIVATE_SECRET' }));
}
function useHomeCredentials(configured: string) {
  vi.stubEnv('CLAUDE_CONFIG_DIR', configured); vi.stubEnv('HOME', directory);
  mkdirSync(join(directory, '.claude'));
  credentialPath = join(directory, '.claude', '.credentials.json');
}
function codexReply(value: Record<string, unknown>) {
  if (value.method === 'initialize') message({ id: 0, result: {} });
  if (value.method === 'account/read') message({ id: value.id, result: { account: { type: 'chatgpt', email: 'PRIVATE' } } });
  if (value.method === 'account/rateLimits/read') message({ id: 2, result: limits });
}

beforeEach(() => {
  directory = quotaSandbox(now);
  vi.stubEnv('CLAUDE_CONFIG_DIR', directory);
  vi.stubEnv('XDG_DATA_HOME', join(directory, 'data'));
  vi.stubEnv('OPENCODE_DB', join(directory, 'missing.db'));
  vi.stubEnv('KIMI_API_KEY', '');
  credentialPath = join(directory, '.credentials.json');
  credential();
  sent = [];
  reply = codexReply;
  child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new Writable({ write(chunk, _encoding, callback) {
    const value = JSON.parse(String(chunk)); sent.push(value); queueMicrotask(() => reply(value)); callback();
  } }), kill: vi.fn() });
  vi.spyOn(processes, 'spawn').mockReturnValue(child as unknown as ReturnType<typeof processes.spawn>);
  const http = mockQuotaHttp(JSON.stringify({ five_hour: { utilization: 5, resets_at: reset }, seven_day: { utilization: 20, resets_at: reset } }));
  httpReply = http.reply; request = http.request; get = http.get;
});
afterEach(() => { resetQuotaSandbox(directory); });

it('collects both subscriptions without Fleet, retaining credits and separate windows but no secrets', async () => {
  for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) vi.stubEnv(key, 'inherited');
  vi.stubEnv('CAPACITY_TEST_ENV', 'preserved');
  const original = readFileSync(credentialPath, 'utf8');
  const result = await builtinCapacity();
  expect(result).toMatchObject({ source: 'builtin', status: 'available', cached: false, products: [
    { product: 'codex', quota: { status: 'available', observed_at: new Date(now).toISOString(), ordinary_usage_allowed: true, pools: [{ credits: { has_credits: true, unlimited: false }, windows: [{ remaining_percent: 75, state: 'open' }] }] } },
    { product: 'claude', quota: { status: 'available', pools: [{ windows: [{ window_minutes: 300, used_percent: 5 }, { window_minutes: 10080, used_percent: 20 }] }] } },
    { product: 'opencode', quota: { status: 'unknown', reason: 'credentials_unavailable' } },
    { product: 'kimi', quota: { status: 'unknown' } },
  ] });
  expect(capacityResultSchema.parse(result)).toEqual(result);
  const env = vi.mocked(processes.spawn).mock.calls[0][2]!.env!;
  expect(env.CAPACITY_TEST_ENV).toBe('preserved');
  for (const key of ['MAKEFLAGS', 'MFLAGS', 'MAKELEVEL']) { expect(env).not.toHaveProperty(key); expect(process.env[key]).toBe('inherited'); }
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(sent).toEqual([
    { method: 'initialize', id: 0, params: { clientInfo: { name: 'project_24_7_capacity', version: '1' } } },
    { method: 'initialized', params: {} }, { method: 'account/read', id: 1, params: { refreshToken: false } },
    { method: 'account/rateLimits/read', id: 2, params: { excludeResetCreditDetails: true } },
    { method: 'account/read', id: 3, params: { refreshToken: false } },
  ]);
  expect(child.kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
  expect(get).toHaveBeenCalledWith('https://api.anthropic.com/api/oauth/usage', expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer PRIVATE_TOKEN' }) }), expect.any(Function));
  expect(readFileSync(credentialPath, 'utf8')).toBe(original);
});

it('reports all missing observations as unknown and retries on the next call', async () => {
  reply = () => child.emit('error', Object.assign(new Error('PRIVATE'), { code: 'ENOENT' }));
  rmSync(credentialPath);
  const result = await builtinCapacity();
  expect(result.status).toBe('unknown');
  expect(result.products[0].quota.reason).toBe('cli_not_found');
  expect(result.products[1].quota.reason).toBe('credentials_unavailable');
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect((await builtinCapacity()).cached).toBe(false);
  expect(processes.spawn).toHaveBeenCalledTimes(2);
});

it.each(['EACCES', 'ENOENT'])('bounds Codex startup failures %s', async code => {
  reply = () => child.emit('error', Object.assign(new Error('PRIVATE'), { code }));
  expect((await collectCodex()).quota.reason).toBe(code === 'ENOENT' ? 'cli_not_found' : 'exec_failed');
});

it.each(['stdin', 'exit', 'timeout', 'oversize', 'invalid', 'rpc', 'init'])('cleans up Codex on %s', async failure => {
  reply = () => {
    if (failure === 'stdin') child.stdin.emit('error', new Error('PRIVATE'));
    if (failure === 'exit') child.emit('exit', 1);
    if (failure === 'oversize') child.stdout.write('PRIVATE'.repeat(10000));
    if (failure === 'invalid') child.stdout.write('{PRIVATE\n');
    if (failure === 'rpc') message({ id: 0, error: { message: 'PRIVATE' } });
    if (failure === 'init') message({ id: 0, result: null });
  };
  const result = collectCodex();
  await vi.advanceTimersByTimeAsync(10000);
  expect((await result).quota.reason).toBe(failure === 'timeout' ? 'timeout' : failure === 'oversize' ? 'output_limit' : failure === 'rpc' ? 'rpc_error' : 'protocol_error');
  expect(child.kill).toHaveBeenCalledOnce();
  child.emit('exit', 0);
  expect(child.kill).toHaveBeenCalledOnce();
});

it.each([null, { type: 'apiKey' }, 'PRIVATE'])('handles non-subscription and invalid account results %j', async account => {
  reply = value => value.method === 'account/read' ? message({ id: 1, result: { account } }) : codexReply(value);
  expect((await collectCodex()).quota.reason).toBe(account === null ? 'not_logged_in' : typeof account === 'string' ? 'protocol_error' : 'api_key_auth_no_subscription_quota');
});

it('ignores notifications and foreign IDs, rejects server requests, and parses split response lines', async () => {
  reply = value => {
    if (value.method === 'initialize') {
      message({ method: 'notice', params: { private: 'PRIVATE' } });
      message({ method: 'account/chatgptAuthTokens/refresh', id: 'server' });
      message({ id: 90, result: {} });
      child.stdout.write('{"id":0,'); child.stdout.write('"result":{}}\n');
    } else codexReply(value);
  };
  expect((await collectCodex()).quota.status).toBe('available');
  expect(sent).toContainEqual({ id: 'server', error: { code: -32601, message: 'method not found' } });
});

it.each([
  {}, { rateLimits: {} }, { rateLimits: limits.rateLimits, rateLimitsByLimitId: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [String(i), limits.rateLimits])) },
])('rejects unusable Codex limits without exposing raw output %j', async raw => {
  reply = value => value.method === 'account/rateLimits/read' ? message({ id: 2, result: raw }) : codexReply(value);
  expect((await collectCodex()).quota.reason).toBe('schema_mismatch');
});

it('normalizes Codex multi-pool, optional and expired windows without duplicate primary pools', async () => {
  const main = { primary: { usedPercent: 100 }, secondary: { usedPercent: 80, windowDurationMins: 10080, resetsAt: now / 1000 }, credits: {} };
  const raw = { rateLimits: main, rateLimitsByLimitId: { main, other: { primary: window } } };
  reply = value => value.method === 'account/rateLimits/read' ? message({ id: 2, result: raw }) : codexReply(value);
  const quota = (await collectCodex()).quota;
  expect(quota.pools).toHaveLength(2);
  expect(quota.pools[0]).toMatchObject({ credits: { has_credits: null, unlimited: null }, windows: [
    { state: 'exhausted', used_percent: 100, remaining_percent: 0, resets_at: null, window_minutes: null },
    { state: 'expired_window', used_percent: null, remaining_percent: null },
  ] });
  expect(quota.pools[1].credits).toBeNull();
  expect(quota.ordinary_usage_allowed).toBeNull();
});

it.each([401, 403, 429, 302, undefined])('keeps Claude HTTP status %s unknown without following redirects', async status => {
  httpReply.status = status;
  const result = await collectClaude();
  expect(result.quota.reason).toBe(status === 401 ? 'provider_unauthorized' : status === 403 ? 'provider_forbidden' : status === 429 ? 'provider_rate_limited' : 'provider_error');
  expect(get).toHaveBeenCalledOnce();
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
});

it.each(['timeout', 'oversize', 'stream', 'connection'])('bounds Claude HTTP %s failures', async failure => {
  httpReply.never = failure === 'timeout' || failure === 'connection';
  httpReply.body = 'PRIVATE'.repeat(10000);
  httpReply.error = failure === 'stream';
  const result = collectClaude();
  if (failure === 'connection') request.emit('error', new Error('PRIVATE'));
  await vi.advanceTimersByTimeAsync(10000);
  expect((await result).quota.reason).toBe(failure === 'timeout' ? 'timeout' : failure === 'oversize' ? 'output_limit' : 'network_error');
});

it.each(['bad-json', 'schema', 'empty', 'expired', 'changed', 'changed-invalid', 'oversize', 'directory', 'symlink'])('rejects Claude credentials: %s', async failure => {
  if (failure === 'bad-json') writeFileSync(credentialPath, '{PRIVATE');
  if (failure === 'schema') writeFileSync(credentialPath, '{}');
  if (failure === 'empty') credential('');
  if (failure === 'expired') credential('PRIVATE_TOKEN', now + 30000);
  if (failure === 'oversize') writeFileSync(credentialPath, 'PRIVATE'.repeat(10000));
  if (failure === 'directory') { rmSync(credentialPath); mkdirSync(credentialPath); }
  if (failure === 'symlink') { rmSync(credentialPath); symlinkSync(join(directory, 'missing'), credentialPath); }
  if (failure.startsWith('changed')) httpReply.beforeResponse = () => {
    if (failure === 'changed') credential('PRIVATE_CHANGED'); else rmSync(credentialPath);
  };
  expect((await collectClaude()).quota.reason).toBe(failure === 'expired' ? 'token_expired' : failure === 'oversize' ? 'output_limit' : failure === 'changed' ? 'credential_changed' : failure === 'changed-invalid' ? 'credential_changed' : 'credentials_unavailable');
});

it.each(['{PRIVATE', '{}', '{"five_hour":{"utilization":"PRIVATE"}}'])('rejects malformed Claude usage %s', async body => {
  httpReply.body = body;
  expect((await collectClaude()).quota.reason).toBe(body === '{PRIVATE' ? 'invalid_response' : 'schema_mismatch');
});

it('supports flat null windows, fractional rounding, expiry and a HOME credential path', async () => {
  useHomeCredentials('relative-ignored');
  writeFileSync(credentialPath, JSON.stringify({ claudeAiOauth: { accessToken: 'PRIVATE_TOKEN' } }));
  httpReply.body = JSON.stringify({ limits: [], five_hour: null, seven_day: { utilization: 99.9, resets_at: null } });
  expect((await collectClaude()).quota.pools[0].windows[0]).toMatchObject({ used_percent: 99, remaining_percent: 1, window_minutes: 10080 });
  httpReply.body = JSON.stringify({ limits: [
    { kind: 'session', percent: 100.4, resets_at: reset },
    { kind: 'weekly_all', percent: 50, resets_at: new Date(now).toISOString() },
    { kind: 'weekly_scoped', percent: 5, resets_at: reset },
  ], five_hour: { utilization: 90, resets_at: reset } });
  expect((await collectClaude()).quota.pools.flatMap(pool => pool.windows)).toMatchObject([
    { state: 'exhausted', used_percent: 100 }, { state: 'expired_window', remaining_percent: null }, { window_minutes: 10080, used_percent: 5 },
  ]);
});

it('keeps Claude scoped and account-wide windows separate and handles optional limit groups', async () => {
  useHomeCredentials('');
  credential();
  httpReply.body = JSON.stringify({ limits: [
    { kind: 'weekly_scoped', percent: 1100, resets_at: Date.parse(reset) / 1000 },
    { kind: 'other', group: 'session', percent: -5 },
    { kind: 'other_week', group: 'weekly', percent: 40 },
    { kind: 'unknown_window', percent: 30 },
    { kind: 'ignored', percent: null },
  ] });
  const pools = (await collectClaude()).quota.pools;
  expect(pools).toHaveLength(2);
  expect(pools[0].windows).toMatchObject([
    { window_minutes: 300, used_percent: 0, resets_at: null }, { window_minutes: 10080 }, { window_minutes: null },
  ]);
  expect(pools[1].windows[0]).toMatchObject({ window_minutes: 10080, used_percent: 1000 });
  httpReply.body = JSON.stringify({ limits: [{ kind: 'weekly_scoped', percent: 50 }] });
  expect((await collectClaude()).quota.pools).toHaveLength(1);
});

it('supports flat scoped keys and rejects excessive account windows', async () => {
  httpReply.body = JSON.stringify({ five_hour: { utilization: 3 }, seven_day_sonnet: { utilization: 4, resets_at: reset }, ignored: 'PRIVATE' });
  expect((await collectClaude()).quota.pools[0].windows).toMatchObject([{ window_minutes: 300 }, { window_minutes: 10080 }]);
  httpReply.body = JSON.stringify({ limits: Array.from({ length: 9 }, () => ({ kind: 'session', percent: 5 })) });
  expect((await collectClaude()).quota.reason).toBe('schema_mismatch');
});

it('returns Claude last-known success on 429, but refuses previous credentials or permanent authorization failures', async () => {
  const success = await collectClaude();
  const path = join(directory, 'cache', 'project-24-7', 'capacity', 'claude.json');
  const saved = readFileSync(path, 'utf8');
  vi.setSystemTime(now + 10000); httpReply.status = 429;
  expect((await collectClaude()).quota).toMatchObject({ status: 'unknown', reason: 'provider_rate_limited', freshness: 'last_known', age_seconds: 10, observed_at: success.quota.observed_at, pools: success.quota.pools });
  expect(readFileSync(path, 'utf8')).toBe(saved);
  credential('PRIVATE_OTHER');
  expect((await collectClaude()).quota.observed_at).toBeNull();
  credential(); httpReply.status = 401;
  expect((await collectClaude()).quota).toMatchObject({ reason: 'provider_unauthorized', observed_at: null });
});

it('retains Codex observations on a later rate-limit RPC failure only after confirming the same account', async () => {
  await collectCodex();
  reply = value => value.method === 'account/rateLimits/read' ? message({ id: 2, error: { message: 'PRIVATE' } }) : codexReply(value);
  expect((await collectCodex()).quota).toMatchObject({ status: 'unknown', reason: 'rpc_error', freshness: 'last_known', age_seconds: 0 });
});

it('keeps an arbitrary CLI startup rejection sanitized', async () => {
  vi.mocked(processes.spawn).mockImplementationOnce(() => { throw undefined; });
  expect((await collectCodex()).quota.reason).toBe('schema_mismatch');
});

it.each([429, 200, 'network'])('rejects Claude account changes during HTTP %s before consulting or replacing history', async status => {
  httpReply.body = JSON.stringify({ five_hour: { utilization: 37 } });
  await collectClaude();
  const path = join(directory, 'cache', 'project-24-7', 'capacity', 'claude.json');
  const original = readFileSync(path, 'utf8');
  httpReply.status = typeof status === 'number' ? status : 200;
  httpReply.error = status === 'network';
  httpReply.beforeResponse = () => credential('PRIVATE_B');
  const result = await collectClaude();
  expect(result.quota).toMatchObject({ status: 'unknown', reason: 'credential_changed', freshness: null, observed_at: null, pools: [] });
  expect(readFileSync(path, 'utf8')).toBe(original);
});

it.each(['changed', 'verify-error'])('rejects Codex %s after a rate-limit failure without previous-account windows', async kind => {
  await collectCodex();
  reply = value => {
    if (value.method === 'account/rateLimits/read') message({ id: 2, error: { message: 'PRIVATE' } });
    else if (value.id === 3) message(kind === 'changed' ? { id: 3, result: { account: { type: 'chatgpt', email: 'PRIVATE_B' } } } : { id: 3, error: {} });
    else codexReply(value);
  };
  expect((await collectCodex()).quota).toMatchObject({ reason: kind === 'changed' ? 'credential_changed' : 'rpc_error', observed_at: null, pools: [] });
});
