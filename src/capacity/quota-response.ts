import type { ClientRequest, IncomingMessage } from 'node:http';
import { QuotaFailure } from './quota.js';

const maximumResponseBytes = 65_536;
const httpStatus = { ok: 200, unauthorized: 401, forbidden: 403, tooManyRequests: 429 };

/** Bounded JSON transport shared by fixed usage and explicit reset endpoints. */
export function quotaResponse(response: IncomingMessage, request: () => ClientRequest, resolve: (value: unknown) => void, reject: (error: unknown) => void) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  response.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > maximumResponseBytes) request().destroy(new QuotaFailure('output_limit'));
    else chunks.push(chunk);
  });
  response.on('error', () => request().destroy(new QuotaFailure('network_error')));
  response.on('end', () => {
    const status = response.statusCode;
    if (status !== httpStatus.ok) {
      reject(new QuotaFailure(quotaFailureReason(status, Buffer.concat(chunks).toString('utf8'))));
      return;
    }
    try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
    catch { reject(new QuotaFailure('invalid_response')); }
  });
}

function quotaFailureReason(status: number | undefined, body: string) {
  switch (status) {
    case httpStatus.unauthorized: return 'provider_unauthorized';
    case httpStatus.forbidden: return disabledAccount(body) ? 'account_disabled' : 'provider_forbidden';
    case httpStatus.tooManyRequests: return 'provider_rate_limited';
    case undefined:
    default: return 'provider_error';
  }
}

function disabledAccount(body: string) {
  try {
    const { error } = JSON.parse(body) as { error?: { type?: string; message?: string } };
    return error?.type === 'account_disabled' || /^(?:your |this )?account (?:has been|is) (?:disabled|deactivated)\b/i.test(error?.message ?? '');
  } catch { return false; }
}
