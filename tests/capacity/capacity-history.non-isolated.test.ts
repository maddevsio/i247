import { withReadOnlyCapacity } from '../../src/capacity/capacity-observation-mode.js';
import { z } from 'zod';
import { capacityResultSchema } from '../../src/capacity/capacity-schema.js';
import { quotaSandbox, resetQuotaSandbox } from '../fixtures/quota-fixture.js';
import { chmodSync, existsSync, renameSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { quotaHistory } from '../../src/capacity/capacity-history.js';
import { observedQuota, quotaWindow, QuotaFailure, failedQuota } from '../../src/capacity/capacity-quota.js';

const quotaHistoryRecord = z.object({ binding: z.string(), entry: capacityResultSchema.shape.products.element });

let directory: string;
let path: string;
const now = Date.parse('2026-11-11T12:00:00Z');
function collect() { return Promise.resolve(observedQuota('claude.oauth_usage', [{ windows: [quotaWindow(300, 20, new Date(now + 1000).toISOString()), quotaWindow(10080, 40, null)] }], null)); }
function failure() { return Promise.reject(new QuotaFailure('provider_rate_limited')); }
beforeEach(() => {
  directory = quotaSandbox(now);
  path = join(directory, 'cache', 'i247', 'capacity', 'claude.json');
});
afterEach(() => { resetQuotaSandbox(directory); });

it('persists only sanitized successful observations, survives restart, ages windows and never writes an error', async () => {
  const success = await quotaHistory('claude', 'PRIVATE_TOKEN', collect);
  const original = readFileSync(path, 'utf8');
  expect(original).not.toContain('PRIVATE');
  expect(statSync(path).mode & 0o777).toBe(0o600);
  vi.setSystemTime(now + 1200);
  vi.resetModules();
  const restarted = await import('../../src/capacity/capacity-history.js');
  const result = await restarted.quotaHistory('claude', 'PRIVATE_TOKEN', () => Promise.reject(new Error('PRIVATE')));
  expect(result).toMatchObject({ status: 'unknown', reason: 'schema_mismatch', observed_at: null });
  const { QuotaFailure: RestartFailure } = await import('../../src/capacity/capacity-quota.js');
  const last = await restarted.quotaHistory('claude', 'PRIVATE_TOKEN', () => Promise.reject(new RestartFailure('network_error')));
  expect(last).toMatchObject({ status: 'unknown', reason: 'network_error', freshness: 'last_known', age_seconds: 1, observed_at: success.observed_at,
    pools: [{ windows: [{ state: 'expired_window', used_percent: null, remaining_percent: null }, { used_percent: 40 }] }] });
  expect(readFileSync(path, 'utf8')).toBe(original);
});

it('keeps a first failure unknown and does not confuse providers or credentials', async () => {
  expect(await quotaHistory('claude', 'one', failure)).toMatchObject({ freshness: null, observed_at: null, reason: 'provider_rate_limited' });
  await quotaHistory('claude', 'one', collect);
  expect((await quotaHistory('claude', 'two', failure)).observed_at).toBeNull();
  const saved = quotaHistoryRecord.parse(JSON.parse(readFileSync(path, 'utf8')));
  saved.entry.product = 'codex'; writeFileSync(path, JSON.stringify(saved));
  expect((await quotaHistory('claude', 'one', failure)).observed_at).toBeNull();
});

it.each(['future', 'old', 'absent', 'failed', 'corrupt'])('refuses %s successful-history records', async kind => {
  await quotaHistory('claude', 'one', collect);
  const saved = quotaHistoryRecord.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (kind === 'future') vi.setSystemTime(now - 1);
  if (kind === 'old') vi.setSystemTime(now + 3600001);
  if (kind === 'absent') saved.entry.quota.observed_at = null;
  if (kind === 'failed') saved.entry.quota.status = 'unknown';
  writeFileSync(path, kind === 'corrupt' ? 'PRIVATE' : JSON.stringify(saved));
  expect((await quotaHistory('claude', 'one', failure)).observed_at).toBeNull();
});

it('retains successes at the one-hour boundary and replaces history only after a new success', async () => {
  await quotaHistory('claude', 'one', collect);
  vi.setSystemTime(now + 3600000);
  expect((await quotaHistory('claude', 'one', failure)).age_seconds).toBe(3600);
  const newer = await quotaHistory('claude', 'two', collect);
  expect((await quotaHistory('claude', 'two', failure)).observed_at).toBe(newer.observed_at);
});

it.each(['permissions', 'symlink', 'file', 'relative', 'empty'])('uses optional private history safely with %s cache paths', async kind => {
  if (kind === 'relative' || kind === 'empty') vi.stubEnv('XDG_CACHE_HOME', kind === 'relative' ? 'relative' : '');
  else {
    const folder = join(directory, 'cache', 'i247'); mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (kind === 'permissions') { mkdirSync(join(folder, 'capacity')); chmodSync(join(folder, 'capacity'), 0o755); }
    if (kind === 'symlink') symlinkSync(directory, join(folder, 'capacity'));
    if (kind === 'file') writeFileSync(join(folder, 'capacity'), 'PRIVATE');
  }
  expect((await quotaHistory('claude', 'PRIVATE', collect)).status).toBe('available');
});

it('never stores a failed or unobserved collector result', async () => {
  await quotaHistory('claude', 'one', collect);
  const saved = readFileSync(path, 'utf8');
  expect((await quotaHistory('claude', 'one', () => Promise.resolve(failedQuota('provider_rate_limited')))).freshness).toBe('last_known');
  const unobserved = await collect(); unobserved.observed_at = null;
  expect((await quotaHistory('claude', 'one', () => Promise.resolve(unobserved))).freshness).toBe('last_known');
  expect(readFileSync(path, 'utf8')).toBe(saved);
});

it('uses the selected history age at the exact boundary without replacing saved success on failure', async () => {
  await quotaHistory('claude', 'one', collect);
  vi.setSystemTime(now + 10);
  expect((await quotaHistory('claude', 'one', failure, undefined, 10)).freshness).toBe('last_known');
  vi.setSystemTime(now + 11);
  expect((await quotaHistory('claude', 'one', failure, undefined, 10)).observed_at).toBeNull();
});

it('recovers existing legacy quota history after rename without splitting the cache', async () => {
  await quotaHistory('claude', 'one', collect);
  renameSync(join(directory, 'cache/i247'), join(directory, 'cache/project-24-7'));
  vi.resetModules();
  const restarted = await import('../../src/capacity/capacity-history.js');
  expect((await restarted.quotaHistory('claude', 'one', () => Promise.reject(new Error('network')))).status).toBe('unknown');
  expect((await quotaHistory('claude', 'one', failure)).freshness).toBe('last_known');
  await quotaHistory('claude', 'one', collect);
  expect(readFileSync(join(directory, 'cache/project-24-7/capacity/claude.json'), 'utf8')).toContain('binding');
});

it('observes current and retained quota in read-only mode without creating or replacing history', async () => {
  const preview = () => withReadOnlyCapacity(() => quotaHistory('claude', 'one', collect));
  expect((await preview()).status).toBe('available');
  expect(existsSync(path)).toBe(false);
  await quotaHistory('claude', 'one', collect);
  const initial = readFileSync(path, 'utf8');
  vi.setSystemTime(now + 30);
  await preview();
  const retained = await withReadOnlyCapacity(() => quotaHistory('claude', 'one', failure));
  expect(retained.freshness).toBe('last_known');
  expect(readFileSync(path, 'utf8')).toBe(initial);
});
