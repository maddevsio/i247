import { quotaResponse } from './quota-response.js';
import { request } from 'node:https';
import { QuotaFailure } from './capacity-quota.js';

const resetRequestTimeoutMs = 25_000;

/** Fixed internal endpoint, no redirects, no raw transport errors or response bodies escape. */
export function postClaudeReset(token: string, organisation: string, grant: string, requestId: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ program: 'cedar_ember', grant_id: grant, request_id: requestId });
    const outgoing = request(`https://api.anthropic.com/api/organizations/${organisation}/reset_rate_limits`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json',
        'anthropic-beta': 'oauth-2025-04-20', 'content-length': Buffer.byteLength(body) },
    }, response => {
      quotaResponse(response, () => outgoing, resolve, reject);
    });
    const timer = setTimeout(() => outgoing.destroy(new QuotaFailure('timeout')), resetRequestTimeoutMs);
    outgoing.on('error', () => reject(new QuotaFailure('network_error')));
    outgoing.on('close', () => clearTimeout(timer));
    outgoing.end(body);
  });
}
