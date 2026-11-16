import type { GithubRequest } from './github-request.ts';

/** Interpret response envelopes/headers, never issue-body prose or credential text. */
export function githubRefusal(value: unknown, request: GithubRequest, failed: boolean) {
  const result = value as { stdout?: unknown; stderr?: unknown; status?: unknown };
  const raw = typeof value === 'string' ? value : String(result?.stdout ?? '');
  const stderr = String(result?.stderr ?? '');
  const envelope = raw.slice(raw.lastIndexOf('\nHTTP') + 1);
  const header = envelope.startsWith('HTTP') ? envelope.split(/\r?\n\r?\n/, 1)[0] : '';
  const body = envelope.slice(header ? header.length : 0).trim();
  const errors = responseErrors(body);
  const unsuccessful = failed || /^HTTP[^\n]*\b[45][0-9]{2}\b/.test(header) || typeof value !== 'string' && result?.status !== 0;
  const rate = rateLimited(errors, stderr, header, unsuccessful)
    || envelopeLimited(header, unsuccessful, body);
  const transient = unsuccessful && /ETIMEDOUT|timeout|timed? out|TLS handshake|EAI_AGAIN|ENOTFOUND|getaddrinfo|Could not resolve host|Temporary failure in name resolution|HTTP(?:\/\S+)?\s+5[0-9]{2}\b/i.test(header + '\n' + stderr + '\n' + String(value));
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

function responseMessage(body: string): string {
  try { return JSON.parse(body).message ?? ''; } catch { return ''; }
}

function envelopeLimited(header: string, failed: boolean, body: string) {
  return /^HTTP[^\n]*\b429\b/.test(header)
    || failed && /secondary rate limit|API rate limit exceeded/i.test(responseMessage(body));
}
