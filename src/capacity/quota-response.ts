import type { ClientRequest, IncomingMessage } from 'node:http';
import { QuotaFailure } from './capacity-quota.js';

/** Bounded JSON transport shared by fixed usage and explicit reset endpoints. */
export function quotaResponse(response: IncomingMessage, request: () => ClientRequest, resolve: (value: unknown) => void, reject: (error: unknown) => void) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  response.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > 65536) request().destroy(new QuotaFailure('output_limit'));
    else chunks.push(chunk);
  });
  response.on('error', () => request().destroy(new QuotaFailure('network_error')));
  response.on('end', () => {
    const status = response.statusCode;
    if (status !== 200) {
      reject(new QuotaFailure(status === 401 ? 'provider_unauthorized' : status === 403 ? 'provider_forbidden' : status === 429 ? 'provider_rate_limited' : 'provider_error'));
      return;
    }
    try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
    catch { reject(new QuotaFailure('invalid_response')); }
  });
}
