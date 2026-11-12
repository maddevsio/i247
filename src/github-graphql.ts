import { VerbRefusal } from './verb-refusal.js';
import { graphqlBudget, prepareGraphqlQuery } from './github-query-budget.js';
import { recordGraphqlCost, recordGraphqlBudget } from './github-accounting.js';
import { githubExec, githubQuota } from './github-process.js';

/** GraphQL uses its own rate bucket, observed through the quota-free REST endpoint. */
export function githubGraphqlQuota() { return githubQuota('graphql'); }

/** Uncertain mutations are never replayed; the shared boundary owns persistent limits. */
export function githubGraphqlRequest(query: string, variables: Record<string, string>) {
  const mutation = /^\s*mutation\b/.test(query);
  query = prepareGraphqlQuery(query, mutation);
  recordGraphqlBudget(graphqlBudget(query).cost);
  const raw = executeGraphql(query, variables);
  const response = decodeGraphql(raw);
  recordGraphqlCost(response.data?.rateLimit?.cost);
  if (response.errors?.length) throw new Error('GitHub GraphQL request failed; retry the same command');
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
