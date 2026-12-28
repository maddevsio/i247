import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { quotaWindowLimit } from './schema.js';
import { claudeGrants } from './claude-grants.js';
import { defaultPolicy } from '../config/policy.js';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { quotaHistory } from './history.js';
import { quotaReset, quotaToken, readQuotaJson, readQuotaUsage } from './io.js';
import { z } from 'zod';
import { failedQuota, quotaReason, observedQuota, quotaWindow, QuotaFailure, type ProductQuota } from './quota.js';

const providerWindowEntryLimit = 16;
const sessionWindowMinutes = 300;
const weeklyWindowMinutes = 10_080;
const oauthExpiryGraceMs = 30_000;
const keychainTimeoutMs = 3_000;
const keychainByteLimit = 65_536;
const keychainSuffixLength = 8;

const credentialSchema = z.object({ claudeAiOauth: z.object({ accessToken: quotaToken, expiresAt: z.number().nullish() }) });
const usageWindow = z.object({ utilization: z.number(), resets_at: quotaReset });
const structuredWindow = z.object({ kind: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), group: z.string().nullish(), percent: z.number().nullish(), resets_at: quotaReset });
const usageSchema = z.object({ limits: z.array(structuredWindow).max(providerWindowEntryLimit).nullish(), five_hour: usageWindow.nullish(), seven_day: usageWindow.nullish() }).catchall(z.unknown());

function keychainCredentials(service: string): unknown {
  return JSON.parse(execFileSync('/usr/bin/security', [
    'find-generic-password', '-a', 'claude-code-user', '-s', service, '-w',
  ], { encoding: 'utf8', timeout: keychainTimeoutMs, maxBuffer: keychainByteLimit, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] }));
}

function credentialSource() {
  const configured = process.env.CLAUDE_CONFIG_DIR;
  const custom = configured && isAbsolute(configured) ? configured : undefined;
  const path = join(custom ?? join(homedir(), '.claude'), '.credentials.json');
  let read = () => readQuotaJson(path);
  let raw: unknown;
  try { raw = read(); }
  catch (error) {
    if (process.platform !== 'darwin' || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const service = custom === undefined ? 'Claude Code-credentials'
      : 'Claude Code-credentials-' + createHash('sha256').update(custom.normalize('NFC')).digest('hex').slice(0, keychainSuffixLength);
    read = () => keychainCredentials(service);
    raw = read();
  }
  return { credential: credentialSchema.parse(raw).claudeAiOauth, currentToken: () => credentialSchema.parse(read()).claudeAiOauth.accessToken };
}

type Usage = z.infer<typeof usageSchema>;
type Pools = ProductQuota['quota']['pools'];

function structuredPools(limits: NonNullable<Usage['limits']>, base: Pools[number]['windows'], scoped: Pools) {
  for (const item of limits) {
    if (item.percent == null) continue;
    const weekly = item.kind === 'weekly_all' || item.kind === 'weekly_scoped' || item.group === 'weekly';
    const session = item.kind === 'session' || item.group === 'session';
    const weeklyMinutes = weekly ? weeklyWindowMinutes : null;
    const minutes = session ? sessionWindowMinutes : weeklyMinutes;
    const window = quotaWindow(minutes, item.percent, item.resets_at ?? null);
    if (item.kind === 'weekly_scoped') scoped.push({ windows: [window] }); else base.push(window);
  }
}

function legacyWindows(input: Usage, base: Pools[number]['windows']) {
  for (const [key, raw] of Object.entries(input)) {
    const match = /^(five_hour|seven_day)(?:_[a-z0-9_]{1,16})?$/.exec(key);
    if (!match || raw == null) continue;
    const item = usageWindow.parse(raw);
    base.push(quotaWindow(match[1] === 'five_hour' ? sessionWindowMinutes : weeklyWindowMinutes, item.utilization, item.resets_at ?? null));
  }
}

export function claudeUsage(raw: unknown) {
  const input = usageSchema.parse(raw);
  const base: Pools[number]['windows'] = [];
  const scoped: Pools = [];
  if (input.limits && input.limits.length > 0) structuredPools(input.limits, base, scoped);
  else legacyWindows(input, base);
  const pools = base.length > 0 ? [{ windows: base }, ...scoped] : scoped;
  const bank = claudeGrants(raw);
  const resets = bank === null || !bank.eligible && bank.grants.length === 0 ? null : {
    available_count: bank.grants.reduce((count, grant) => count + grant.resets_left, 0),
    expires_at: bank.grants.flatMap(grant => grant.ends_at == null ? [] : [new Date(grant.ends_at).toISOString()]).sort(),
  };
  if (base.length > quotaWindowLimit || !pools.length && resets === null) throw new QuotaFailure('schema_mismatch');
  return { ...observedQuota('claude.oauth_usage', pools, null), resets };
}

export async function collectClaude(historyMs = defaultPolicy.capacityHistoryMs): Promise<ProductQuota> {
  try {
    let source;
    try { source = credentialSource(); }
    catch (error) { throw error instanceof QuotaFailure ? error : new QuotaFailure('credentials_unavailable'); }
    const { credential, currentToken } = source;
    if (credential.expiresAt != null && credential.expiresAt <= Date.now() + oauthExpiryGraceMs) throw new QuotaFailure('token_expired');
    const quota = await quotaHistory('claude', credential.accessToken, async () => {
      return claudeUsage(await readQuotaUsage('claude', credential.accessToken));
    }, currentToken, historyMs);
    return { product: 'claude', quota: { ...quota, resets: quota.freshness === 'live' ? quota.resets : null } };
  } catch (error) {
    return { product: 'claude', quota: failedQuota(quotaReason(error)) };
  }
}
