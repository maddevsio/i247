import { randomUUID } from 'node:crypto';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import * as https from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { collectOpenCode } from '../../src/capacity/opencode.js';
import { collectKimi } from '../../src/capacity/kimi.js';
import { mockQuotaHttp, quotaSandbox, resetQuotaSandbox } from '../fixtures/quota-fixture.js';

vi.mock('node:https', { spy: true });
let directory: string;
let data: string;
let kimiPath: string;
let http: ReturnType<typeof mockQuotaHttp>;
const now = Date.parse('2026-11-11T12:00:00Z');
const reset = '2026-11-12T12:00:00Z';
let kimiAccess: string;
let kimiRefresh: string;

function kimiCredential(expires_at: number | null = now / 1000 + 60) { fs.writeFileSync(kimiPath, JSON.stringify({ access_token: kimiAccess, expires_at, refresh_token: kimiRefresh })); }
function openCodeUsage() { return { usage: { rolling: { percent: 15, status: 'ok', resetsAt: reset }, weekly: { percent: 80, status: 'rate-limited', resetsAt: reset }, monthly: { percent: 30, status: 'ok', resetsAt: reset } } }; }
function database(values: unknown[], schema = 'CREATE TABLE credential(integration_id TEXT, active INTEGER, value TEXT)') {
  const path = join(data, 'opencode.db');
  const db = new DatabaseSync(path); db.exec(schema);
  for (const value of values) db.prepare('INSERT INTO credential VALUES (?, ?, ?)').run('opencode-go', 1, typeof value === 'string' ? value : JSON.stringify(value));
  db.close(); return path;
}
beforeEach(() => {
  directory = quotaSandbox(now);
  data = join(directory, 'data', 'opencode'); fs.mkdirSync(data, { recursive: true });
  kimiAccess = randomUUID();
  kimiRefresh = randomUUID();
  kimiPath = join(directory, '.kimi-code', 'credentials', 'kimi-code.json'); fs.mkdirSync(join(directory, '.kimi-code', 'credentials'), { recursive: true });
  vi.stubEnv('XDG_DATA_HOME', join(directory, 'data')); vi.stubEnv('OPENCODE_DB', ''); vi.stubEnv('KIMI_API_KEY', '');
  http = mockQuotaHttp('{}');
});
afterEach(() => { resetQuotaSandbox(directory); });

it.each([false, true])('limits the SQLite warning filter to synchronous loading and restores it after failure=%s', async fail => {
  database([{ type: 'key', key: 'PRIVATE_GO' }]);
  http.reply.body = JSON.stringify(openCodeUsage());
  const emitWarning = vi.spyOn(process, 'emitWarning').mockImplementation(() => {});
  const message = 'SQLite is an experimental feature and might change at any time';
  const error = new Error(message);
  const options = { type: 'ExperimentalWarning', code: 'OTHER' };
  const load = vi.spyOn(process, 'getBuiltinModule').mockImplementation(id => {
    expect(id).toBe('node:sqlite');
    process.emitWarning(message, 'ExperimentalWarning');
    process.emitWarning('Another experimental feature', 'ExperimentalWarning');
    process.emitWarning(message, 'DeprecationWarning', 'OTHER');
    process.emitWarning(error, options);
    if (fail) throw new Error('load failed');
    return { DatabaseSync };
  });
  expect((await collectOpenCode()).quota.status).toBe(fail ? 'unknown' : 'available');
  expect(process.emitWarning).toBe(emitWarning);
  expect(emitWarning.mock.calls).toEqual(Array.from({ length: fail ? 1 : 2 }, () => [
    ['Another experimental feature', 'ExperimentalWarning'],
    [message, 'DeprecationWarning', 'OTHER'], [error, options],
  ]).flat());
  load.mockRestore();
  process.emitWarning('After loading', 'ExperimentalWarning');
  expect(emitWarning).toHaveBeenLastCalledWith('After loading', 'ExperimentalWarning');
  expect((await collectOpenCode()).quota.status).toBe('available');
  expect(process.emitWarning).toBe(emitWarning);
});

it('reads only the active OpenCode Go SQLite credential and normalizes all three account windows', async () => {
  const path = database([{ type: 'key', key: 'PRIVATE_GO' }]);
  vi.stubEnv('OPENCODE_DB', path);
  const before = fs.readFileSync(path);
  const db = new DatabaseSync(path); db.prepare('INSERT INTO credential VALUES (?, ?, ?)').run('other', 1, 'PRIVATE_OTHER'); db.prepare('INSERT INTO credential VALUES (?, ?, ?)').run('opencode-go', 0, 'PRIVATE_INACTIVE'); db.close();
  const original = fs.readFileSync(path);
  expect(before).not.toEqual(original);
  http.reply.body = JSON.stringify(openCodeUsage());
  const result = await collectOpenCode();
  expect(result).toMatchObject({ product: 'opencode', quota: { status: 'available', source: 'opencode.zen_go_usage', pools: [{ windows: [
    { window_minutes: 300, remaining_percent: 85 }, { window_minutes: 10080, used_percent: 100, state: 'exhausted' }, { window_minutes: null, used_percent: 30 },
  ] }] } });
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(fs.readFileSync(path)).toEqual(original);
  expect(https.get).toHaveBeenCalledWith('https://opencode.ai/zen/go/v1/usage', expect.objectContaining({ headers: { authorization: 'Bearer PRIVATE_GO', accept: 'application/json' } }), expect.any(Function));
});

it.each(['json', 'relative', 'default'])('supports legacy OpenCode JSON with %s directory selection', async mode => {
  if (mode !== 'json') {
    vi.stubEnv('XDG_DATA_HOME', mode === 'relative' ? 'relative' : '');
    vi.stubEnv('OPENCODE_DB', 'relative');
    data = join(directory, '.local', 'share', 'opencode'); fs.mkdirSync(data, { recursive: true });
  }
  fs.writeFileSync(join(data, 'auth.json'), JSON.stringify({ 'opencode-go': { type: 'api', key: 'PRIVATE_LEGACY' } }));
  http.reply.body = JSON.stringify(openCodeUsage());
  expect((await collectOpenCode()).quota.status).toBe('available');
  http.reply.status = 429; vi.setSystemTime(now + 12000);
  expect((await collectOpenCode()).quota).toMatchObject({ status: 'unknown', freshness: 'last_known', age_seconds: 12, reason: 'provider_rate_limited' });
});

const unavailableStores = ['missing', 'empty-db', 'symlink', 'directory', 'bad-parent'] as const;
const malformedStores = ['bad-json', 'oversize', 'bad-schema', 'legacy-bad'] as const;
it.each([
  ...unavailableStores.map(kind => [kind, 'credentials_unavailable'] as const),
  ...malformedStores.map(kind => [kind, 'schema_mismatch'] as const),
  ['ambiguous', 'ambiguous_account'],
] as const)('keeps %s OpenCode credentials unknown and never falls back across stores', async (kind, expectedReason) => {
  const path = join(data, 'opencode.db');
  if (kind === 'empty-db') database([]);
  if (kind === 'ambiguous') database([{ type: 'key', key: 'one' }, { type: 'key', key: 'two' }]);
  if (kind === 'bad-json') database(['PRIVATE']);
  if (kind === 'oversize') database(['PRIVATE'.repeat(3000)]);
  if (kind === 'bad-schema') database([], 'CREATE TABLE other(value TEXT)');
  if (kind === 'symlink') fs.symlinkSync(join(data, 'missing'), path);
  if (kind === 'directory') fs.mkdirSync(path);
  if (kind === 'bad-parent') { fs.writeFileSync(path, 'PRIVATE'); vi.stubEnv('OPENCODE_DB', join(path, 'db')); }
  if (kind === 'legacy-bad') fs.writeFileSync(join(data, 'auth.json'), '{}');
  const result = await collectOpenCode();
  expect(result.quota.reason).toBe(expectedReason);
  expect(http.get).not.toHaveBeenCalled();
});

it('rejects incomplete OpenCode usage and missing reset observations', async () => {
  database([{ type: 'key', key: 'PRIVATE' }]);
  expect((await collectOpenCode()).quota.reason).toBe('schema_mismatch');
  const raw = openCodeUsage(); raw.usage.rolling.resetsAt = null as never;
  http.reply.body = JSON.stringify(raw);
  expect((await collectOpenCode()).quota.reason).toBe('invalid_response');
});

it('reads Kimi OAuth without writing credentials, preserves current windows and expires elapsed resets', async () => {
  kimiCredential(); const original = fs.readFileSync(kimiPath);
  const extraMarker = randomUUID();
  http.reply.body = JSON.stringify({ usages: {
    limit_5h: { used_ratio: 0.25, reset_time: reset }, limit_7d: { used_ratio: 1, reset_time: now / 1000 },
    limit_month_total: { used_ratio: 0.1 }, limit_custom: { used_ratio: 0.2, reset_time: null },
  }, booster_wallet: { token: extraMarker } });
  const result = await collectKimi();
  expect(result.quota).toMatchObject({ source: 'kimi.code_usages', status: 'available', pools: [{ windows: [
    { window_minutes: 300, used_percent: 25 }, { window_minutes: 10080, state: 'expired_window', remaining_percent: null },
    { window_minutes: null, used_percent: 10 }, { window_minutes: null, used_percent: 20 },
  ] }] });
  expect(fs.readFileSync(kimiPath)).toEqual(original);
  expect(JSON.stringify(result)).not.toContain(kimiAccess);
  expect(JSON.stringify(result)).not.toContain(kimiRefresh);
  expect(JSON.stringify(result)).not.toContain(extraMarker);
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(https.get).toHaveBeenCalledWith('https://api.kimi.com/coding/v1/usages', expect.objectContaining({ headers: asymmetric.objectContaining({ authorization: `Bearer ${kimiAccess}` }) }), expect.any(Function));
  http.reply.status = 503;
  expect((await collectKimi()).quota.freshness).toBe('last_known');
});

it('uses an explicit environment API key only after OAuth expiry and keeps its observation separate', async () => {
  kimiCredential(now / 1000);
  expect((await collectKimi()).quota.reason).toBe('token_expired');
  vi.stubEnv('KIMI_API_KEY', 'PRIVATE_API_KEY');
  http.reply.body = JSON.stringify({ usages: { limit_5h: { used_ratio: 0.3 } } });
  expect((await collectKimi()).quota.source).toBe('kimi.code_usages_api_key');
  kimiCredential(null); http.reply.status = 429;
  expect((await collectKimi()).quota.freshness).toBeNull();
});

it.each(['missing', 'invalid-token', 'bad-json'])('keeps %s Kimi OAuth credentials unknown without API-key guessing', async kind => {
  vi.stubEnv('KIMI_API_KEY', 'PRIVATE_API');
  if (kind === 'invalid-token') fs.writeFileSync(kimiPath, '{"access_token":""}');
  if (kind === 'bad-json') fs.writeFileSync(kimiPath, 'PRIVATE');
  expect((await collectKimi()).quota.reason).toBe(kind === 'missing' ? 'credentials_unavailable' : 'schema_mismatch');
  expect(http.get).not.toHaveBeenCalled();
});

it('normalizes legacy Kimi account/limit windows and lets current ratio windows take precedence', async () => {
  kimiCredential(null);
  http.reply.body = JSON.stringify({ usages: { limit_7d: { used_ratio: 0.2 } }, usage: { limit: 100, remaining: 1 }, limits: [
    { window: { duration: 5, timeUnit: 'TIME_UNIT_HOUR' }, detail: { limit_units: 100, remaining_units: 50, resetAt: reset } },
    { window: { duration: 30, unit: 'second' }, detail: { limit: 50, used: 25, resetTime: reset } },
    { window: { duration: 1, unit: 'day' }, detail: { limit: 100, remaining: 500, reset_at: reset } },
  ] });
  expect((await collectKimi()).quota.pools[0].windows).toMatchObject([
    { window_minutes: 10080, used_percent: 20 }, { window_minutes: 300, used_percent: 50 },
    { window_minutes: null, used_percent: 50 }, { window_minutes: 1440, used_percent: 0 },
  ]);
});

it.each([
  { limit_window_seconds: 300, limit: 100, remaining: 90 },
  { reset_after_seconds: 30, limit: 100, used: 50 },
  { window: { duration: 2, unit: 'minute' }, limit: 100, remaining: 80 },
  { limit: 100, remaining: 70 },
])('recognizes legacy Kimi account duration %j', async usage => {
  kimiCredential(); http.reply.body = JSON.stringify({ usage });
  expect((await collectKimi()).quota.status).toBe('available');
});

it.each([
  {}, { usages: { private: {} } }, { usages: { limit_5h: { used_ratio: -1 } } },
  { usage: {} }, { usage: { limit: 0 } }, { usage: { limit: 100 } },
  { usage: { limit: 100, remaining: 10, reset_at: 'PRIVATE' } },
  { usage: { limit: 100, used: 101 } },
  { usages: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`limit_${i}`, { used_ratio: 0.1 }])) },
  { limits: [{ window: 'PRIVATE' }, { window: { duration: 1, unit: 1 } }, { window: { duration: 1, unit: 'unknown' } }, { window: { duration: 5259600 * 60, unit: 'day' } }] },
  { limits: [{ window: { duration: 1, unit: 'hour' }, detail: null }] },
])('keeps unrecognized Kimi usage unknown %j', async value => {
  kimiCredential(); http.reply.body = JSON.stringify(value);
  expect((await collectKimi()).quota.status).toBe('unknown');
});

it.each(['sqlite', 'json'])('fences OpenCode %s credential switches during a failed request', async store => {
  const auth = join(data, 'auth.json');
  const first = { type: 'key', key: 'PRIVATE_A' };
  const path = store === 'sqlite' ? database([first]) : auth;
  if (store === 'json') fs.writeFileSync(auth, JSON.stringify({ 'opencode-go': first }));
  http.reply.body = JSON.stringify(openCodeUsage());
  await collectOpenCode();
  http.reply.status = 429;
  http.reply.beforeResponse = () => {
    const next = { type: 'key', key: 'PRIVATE_B' };
    if (store === 'json') fs.writeFileSync(auth, JSON.stringify({ 'opencode-go': next }));
    else { const db = new DatabaseSync(path); db.prepare('UPDATE credential SET value = ?').run(JSON.stringify(next)); db.close(); }
  };
  expect((await collectOpenCode()).quota).toMatchObject({ reason: 'credential_changed', observed_at: null, pools: [] });
});

it.each(['oauth', 'api-key'])('fences Kimi %s credential switches during a failed request', async source => {
  kimiCredential(source === 'oauth' ? null : now / 1000);
  vi.stubEnv('KIMI_API_KEY', randomUUID());
  http.reply.body = JSON.stringify({ usages: { limit_5h: { used_ratio: 0.37 } } });
  await collectKimi();
  http.reply.status = 429;
  http.reply.beforeResponse = () => {
    if (source === 'oauth') fs.writeFileSync(kimiPath, JSON.stringify({ access_token: randomUUID() }));
    else vi.stubEnv('KIMI_API_KEY', randomUUID());
  };
  expect((await collectKimi()).quota).toMatchObject({ reason: 'credential_changed', observed_at: null, pools: [] });
});
