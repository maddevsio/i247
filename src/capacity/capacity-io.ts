import { quotaResponse } from './quota-response.js';
import { constants, openSync, fstatSync, readSync, closeSync } from 'node:fs';
import { get } from 'node:https';
import { z } from 'zod';
import { QuotaFailure } from './capacity-quota.js';

export const quotaToken = z.string().min(1).max(8192).regex(/^[\x21-\x7e]+$/);
export const quotaReset = z.union([z.iso.datetime({ offset: true }), z.number().min(1).max(253402300799).transform(value => new Date(value * 1000).toISOString())]).nullish();

export function readQuotaJson(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new QuotaFailure('credentials_unavailable');
    const buffer = Buffer.alloc(65537);
    const size = readSync(fd, buffer, 0, buffer.length, 0);
    if (size > 65536) throw new QuotaFailure('output_limit');
    return JSON.parse(buffer.toString('utf8', 0, size));
  } finally { closeSync(fd); }
}

const endpoints = {
  claude: 'https://api.anthropic.com/api/oauth/usage',
  opencode: 'https://opencode.ai/zen/go/v1/usage',
  kimi: 'https://api.kimi.com/coding/v1/usages',
};

/** Only fixed read-only usage endpoints; never follow redirects or echo errors. */
export function readQuotaUsage(provider: keyof typeof endpoints, token: string, resetDetails = false): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json' };
    if (provider === 'claude') Object.assign(headers, { 'anthropic-beta': 'oauth-2025-04-20', 'anthropic-version': '2023-06-01' });
    const request = get(endpoints[provider] + (provider === 'claude' && resetDetails ? '?cedar_ember=1&skip_spend=1' : ''), { headers }, response => {
      quotaResponse(response, () => request, resolve, reject);
    });
    const timer = setTimeout(() => request.destroy(new QuotaFailure('timeout')), 10000);
    request.on('error', error => reject(error instanceof QuotaFailure ? error : new QuotaFailure('network_error')));
    request.on('close', () => clearTimeout(timer));
  });
}
