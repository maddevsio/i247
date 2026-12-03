import { githubReadTimeoutMs, githubRichResponseByteLimit } from './transport-limits.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';
import { graphqlBudget, prepareGraphqlQuery } from './github-query-budget.js';
import { recordGraphqlCost, recordGraphqlBudget } from './github-accounting.js';
import { githubExec, githubQuota } from './github-process.js';

/** GraphQL uses its own rate bucket, observed through the quota-free REST endpoint. */
export function githubGraphqlQuota() { return githubQuota('graphql'); }

/** Uncertain mutations are never replayed; the shared boundary owns persistent limits. */
export function githubGraphqlRequest(query: string, variables: Record<string, string | number>, observeHeaders?: (headers: string) => void) {
  const mutation = /^\s*mutation\b/.test(query);
  query = prepareGraphqlQuery(query, mutation);
  recordGraphqlBudget(graphqlBudget(query).cost);
  const raw = executeGraphql(query, variables);
  const response = decodeGraphql(raw);
  recordGraphqlCost(response.data?.rateLimit?.cost);
  if (response.errors?.length) throw new Error('GitHub GraphQL request failed; retry the same command');
  const headers = /^HTTP[\s\S]*?\r?\n\r?\n/.exec(raw)?.[0];
  if (headers) observeHeaders?.(headers);
  return response.data;
}

function executeGraphql(query: string, variables: Record<string, string | number>) {
  try {
    return githubExec('gh', ['api', 'graphql', '--include', '--method', 'POST', '--input', '-'], {
      encoding: 'utf8', input: JSON.stringify({ query, variables }), timeout: githubReadTimeoutMs, maxBuffer: githubRichResponseByteLimit,
    });
  } catch (error) {
    recordGraphqlCost(undefined);
    const failure = error as { stdout?: string; stderr?: string; code?: string };
    if (failure.code === 'ENOBUFS') throw new VerbRefusal('GitHub response exceeds the 16 MiB request limit; observation incomplete');
    throw error;
  }
}

const graphqlEnvelope = z.object({
  data: z.looseObject({ rateLimit: z.looseObject({ cost: z.unknown() }).nullish() }).nullish(),
  errors: z.array(z.unknown()).nullish(),
});

function decodeGraphql(raw: string) {
  try { return graphqlEnvelope.parse(JSON.parse(raw.replace(/^HTTP[\s\S]*?\r?\n\r?\n/, ''))); }
  catch {
    recordGraphqlCost(undefined);
    throw new VerbRefusal('GitHub GraphQL response invalid; charged cost unknown');
  }
}
