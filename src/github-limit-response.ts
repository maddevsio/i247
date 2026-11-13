import type { GithubRequest } from './github-request.ts';

/** Interpret response envelopes/headers, never issue-body prose or credential text. */
export function githubRefusal(value: unknown, request: GithubRequest, failed: boolean) {
  const result = value as { stdout?: unknown; stderr?: unknown; status?: unknown };
  const raw = typeof value === 'string' ? value : String(result?.stdout ?? '');
  const stderr = String(result?.stderr ?? '');
  const header = raw.startsWith('HTTP') ? raw.split(/\r?\n\r?\n/, 1)[0] : '';
  const body = raw.slice(header ? header.length : 0).trim();
  const errors = responseErrors(body);
  const unsuccessful = failed || typeof value !== 'string' && result?.status !== 0;
  const rate = rateLimited(errors, stderr, header, unsuccessful);
  const transient = unsuccessful && /ETIMEDOUT|timeout|timed? out|TLS handshake|HTTP(?:\/\S+)?\s+5[0-9]{2}\b/i.test(header + '\n' + stderr + '\n' + String(value));
  const success = !unsuccessful && !errors.length;
  return { rate, transient, success, header, graphql: request.transport === 'GraphQL' };
}
export function refusalDelay(header: string, backoff: number, now: number) {
  const retry = /retry-after:\s*([^\r\n]+)/i.exec(header)?.[1];
  if (retry) {
    const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - now;
    if (Number.isFinite(delay)) return Math.max(1000, delay);
  }
  const reset = /x-ratelimit-reset:\s*(\d+)/i.exec(header)?.[1];
  if (/x-ratelimit-remaining:\s*0\b/i.test(header) && reset) return Math.max(1000, Number(reset) * 1000 - now);
  return backoff;
}

function responseErrors(body: string): { type?: string; message?: string }[] {
  try { return JSON.parse(body).errors ?? []; } catch { return []; }
}

function rateLimited(errors: { type?: string; message?: string }[], stderr: string, header: string, failed: boolean) {
  return errors.some(error => error.type === 'RATE_LIMITED' || /secondary rate limit/i.test(error.message ?? ''))
    || failed && /rate.?limit|secondary/i.test(stderr) || /retry-after:/i.test(header) && !/^HTTP[^\n]*\b5[0-9]{2}\b/.test(header)
    || /^HTTP[^\n]*\b(?:403|429)\b/.test(header) && /x-ratelimit-remaining:\s*0\b/i.test(header);
}
