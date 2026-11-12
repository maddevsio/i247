import { VerbRefusal } from './verb-refusal.js';
import { prepareGraphqlQuery } from './github-query-budget.js';
import { recordGraphqlCost } from './github-accounting.js';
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
  query = prepareGraphqlQuery(query, mutation);
  const delay = Math.max(retryAfter, mutation ? mutationAfter : 0) - Date.now();
  if (delay > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay);
  if (mutation) mutationAfter = Date.now() + 1000;
  const raw = executeGraphql(query, variables);
  const response = decodeGraphql(raw);
  recordGraphqlCost(response.data?.rateLimit?.cost);
  if (response.errors?.some((error: { type?: string; message?: string }) => error.type === 'RATE_LIMITED' || /secondary rate limit/i.test(error.message ?? ''))) limited(raw);
  if (response.errors?.length) throw new Error('GitHub GraphQL request failed; retry the same command');
  backoff = 60000;
  return response.data;
}

function executeGraphql(query: string, variables: Record<string, string>) {
  try {
    return githubExec('gh', ['api', 'graphql', '--include', '--method', 'POST', '--input', '-'], {
      encoding: 'utf8', input: JSON.stringify({ query, variables }), timeout: 30000, maxBuffer: 16 * 1024 * 1024,
    });
  } catch (error) {
    recordGraphqlCost(undefined);
    const failure = error as { stdout?: string; stderr?: string; code?: string };
    const details = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}`;
    if (/rate.?limit|secondary|retry-after:/i.test(details)) limited(details);
    if (failure.code === 'ENOBUFS') throw new VerbRefusal('GitHub response exceeds the 16 MiB request limit; observation incomplete');
    if (/timeout|timed out|HTTP 50[234]/i.test(details + String(error))) throw new VerbRefusal('GitHub unavailable (network timeout); retry the same command');
    throw error;
  }
}

function decodeGraphql(raw: string) {
  try { return JSON.parse(raw.replace(/^HTTP[\s\S]*?\r?\n\r?\n/, '')); }
  catch {
    recordGraphqlCost(undefined);
    throw new VerbRefusal('GitHub GraphQL response invalid; charged cost unknown');
  }
}
