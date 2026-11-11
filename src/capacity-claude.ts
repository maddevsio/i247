import { constants, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { get } from 'node:https';
import { z } from 'zod';
import { failedQuota, observedQuota, quotaWindow, QuotaFailure, type ProductQuota } from './capacity-quota.js';

const credentialSchema = z.object({ claudeAiOauth: z.object({ accessToken: z.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/), expiresAt: z.number().finite().optional() }) });
const resetSchema = z.union([z.iso.datetime({ offset: true }), z.number().min(1).max(253402300799).transform(value => new Date(value * 1000).toISOString())]).nullish();
const usageWindow = z.object({ utilization: z.number(), resets_at: resetSchema });
const structuredWindow = z.object({ kind: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), group: z.string().nullish(), percent: z.number().nullish(), resets_at: resetSchema });
const usageSchema = z.object({ limits: z.array(structuredWindow).max(16).nullish(), five_hour: usageWindow.nullish(), seven_day: usageWindow.nullish() }).catchall(z.unknown());

function credentials(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new QuotaFailure('credentials_unavailable');
    const buffer = Buffer.alloc(65537);
    const size = readSync(fd, buffer, 0, buffer.length, 0);
    if (size > 65536) throw new QuotaFailure('output_limit');
    return credentialSchema.parse(JSON.parse(buffer.toString('utf8', 0, size))).claudeAiOauth;
  } finally { closeSync(fd); }
}

function usage(token: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const request = get('https://api.anthropic.com/api/oauth/usage', { headers: {
      authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'anthropic-version': '2023-06-01', accept: 'application/json',
    } }, response => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 65536) request.destroy(new QuotaFailure('output_limit'));
        else chunks.push(chunk);
      });
      response.on('error', () => request.destroy(new QuotaFailure('network_error')));
      response.on('end', () => {
        const status = response.statusCode;
        if (status !== 200) {
          reject(new QuotaFailure(status === 401 ? 'provider_unauthorized' : status === 403 ? 'provider_forbidden' : status === 429 ? 'provider_rate_limited' : 'provider_error'));
          return;
        }
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(new QuotaFailure('invalid_response')); }
      });
    });
    const timer = setTimeout(() => request.destroy(new QuotaFailure('timeout')), 10000);
    request.on('error', error => reject(error instanceof QuotaFailure ? error : new QuotaFailure('network_error')));
    request.on('close', () => clearTimeout(timer));
  });
}

export async function collectClaude(): Promise<ProductQuota> {
  try {
    const configured = process.env.CLAUDE_CONFIG_DIR;
    const path = join(configured && isAbsolute(configured) ? configured : join(homedir(), '.claude'), '.credentials.json');
    let credential;
    try { credential = credentials(path); }
    catch (error) { throw error instanceof QuotaFailure ? error : new QuotaFailure('credentials_unavailable'); }
    if (credential.expiresAt !== undefined && credential.expiresAt <= Date.now() + 30000) throw new QuotaFailure('token_expired');
    const raw = await usage(credential.accessToken);
    if (credentials(path).accessToken !== credential.accessToken) throw new QuotaFailure('credential_changed');
    const input = usageSchema.parse(raw);
    const base: ProductQuota['quota']['pools'][number]['windows'] = [];
    const scoped: ProductQuota['quota']['pools'] = [];
    if (input.limits && input.limits.length > 0) {
      for (const item of input.limits) {
        if (item.percent == null) continue;
        const minutes = item.kind === 'session' || item.group === 'session' ? 300
          : item.kind === 'weekly_all' || item.kind === 'weekly_scoped' || item.group === 'weekly' ? 10080 : null;
        const window = quotaWindow(minutes, item.percent, item.resets_at ?? null);
        if (item.kind === 'weekly_scoped') scoped.push({ windows: [window] }); else base.push(window);
      }
    } else {
      for (const [key, raw] of Object.entries(input)) {
        const match = /^(five_hour|seven_day)(?:_[a-z0-9_]{1,16})?$/.exec(key);
        if (!match || raw == null) continue;
        const item = usageWindow.parse(raw);
        base.push(quotaWindow(match[1] === 'five_hour' ? 300 : 10080, item.utilization, item.resets_at ?? null));
      }
    }
    if (base.length > 8 || base.length + scoped.length === 0) throw new QuotaFailure('schema_mismatch');
    const pools = base.length > 0 ? [{ windows: base }, ...scoped] : scoped;
    return { product: 'claude', quota: observedQuota('claude.oauth_usage', pools, null) };
  } catch (error) {
    return { product: 'claude', quota: failedQuota(error instanceof QuotaFailure ? error.reason : 'schema_mismatch') };
  }
}
