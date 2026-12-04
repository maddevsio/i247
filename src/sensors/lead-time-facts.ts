import { z } from 'zod';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { commitShaSchema } from '../model/commit-sha.js';

const factsSchema = z.record(z.string(), z.object({
  mergedAt: z.string().nullable().optional(),
  mergeCommit: z.object({ oid: commitShaSchema }).nullable().optional(),
  statusCheckRollup: z.object({ contexts: z.object({ nodes: z.array(z.object({
    name: z.string().optional(), conclusion: z.string().nullable().optional(), completedAt: z.string().nullable().optional(),
  })) }) }).nullable().optional(),
}).nullable());

/** One bounded query for all delivered PRs and their exact-head check timestamps. */
const repositoryEnvelopeSchema = z.object({ repository: z.unknown() });

export function leadTimeFacts(repository: string, deliveries: { pr: number; sha: string }[]) {
  if (!deliveries.length) return {};
  const [owner, name] = repository.split('/');
  const fields = deliveries.map((delivery, index) => `
    pr${index}: pullRequest(number: ${delivery.pr}) { mergedAt mergeCommit { oid } }
    ci${index}: object(expression: ${JSON.stringify(delivery.sha)}) {
      ... on Commit { statusCheckRollup { contexts(first: 100) {
        nodes { ... on CheckRun { name conclusion completedAt } }
      } } }
    }`).join('\n');
  return factsSchema.parse(repositoryEnvelopeSchema.parse(githubGraphqlRequest(
    `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`,
    { owner, name },
  )).repository);
}
