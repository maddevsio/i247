import { githubExec, githubQuota, GithubRateLimit } from './github-process.js';

let mutationAfter = 0;
let retryAfter = 0;
let backoff = 60000;

/** GraphQL uses its own rate bucket, observed through the quota-free REST endpoint. */
export function githubGraphqlQuota() { return githubQuota('graphql'); }

function limited(details: string): never {
  const seconds = /retry-after:\s*(\d+)/i.exec(details)?.[1];
  const delay = seconds === undefined ? backoff : Number(seconds) * 1000;
  retryAfter = Date.now() + delay;
  backoff = Math.min(backoff * 2, 900000);
  throw new GithubRateLimit(`GitHub GraphQL rate limit; retry the same command after ${delay / 1000}s`);
}

/** Synchronous execution serializes writes; saved spacing/backoff precedes side effects.
 * Uncertain mutations are never replayed automatically, including secondary limits. */
export function githubGraphqlRequest(query: string, variables: Record<string, string>) {
  const mutation = /^\s*mutation\b/.test(query);
  const delay = Math.max(retryAfter, mutation ? mutationAfter : 0) - Date.now();
  if (delay > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
  if (mutation) mutationAfter = Date.now() + 1000;
  let raw: string;
  try {
    raw = githubExec('gh', ['api', 'graphql', '--include', '--method', 'POST', '--input', '-'], {
      encoding: 'utf8', input: JSON.stringify({ query, variables }), timeout: 30000, maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string };
    const details = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`;
    if (/rate.?limit|secondary|retry-after:/i.test(details)) limited(details);
    throw error;
  }
  const response = JSON.parse(raw.replace(/^HTTP[\s\S]*?\r?\n\r?\n/, ''));
  if (response.errors?.some((error: { type?: string; message?: string }) => error.type === 'RATE_LIMITED' || /secondary rate limit/i.test(error.message ?? ''))) limited(raw);
  if (response.errors?.length) throw new Error('GitHub GraphQL request failed; retry the same command');
  backoff = 60000;
  return response.data;
}
