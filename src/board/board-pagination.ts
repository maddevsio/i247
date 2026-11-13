import { z } from 'zod';
import * as graphql from '../github/github-graphql.js';
import * as connections from '../github/github-graphql-pagination.js';
import { boardLabels } from './board-graphql-schema.js';

/** Board query shapes use the same traversal as native metadata observations. */
export function boardPages<T extends z.ZodType>(repository: string, key: string, selection: string, schema: T, initial: z.infer<ReturnType<typeof connections.githubConnection<T>>>) {
  const [owner, name] = repository.split('/');
  return connections.githubGraphqlPages(cursor => {
    if (cursor === null) return initial;
    const query = `query($owner:String!,$name:String!,$cursor:String!){repository(owner:$owner,name:$name){${selection}} rateLimit{cost remaining resetAt}}`;
    const result = z.object({ repository: z.object({ [key]: connections.githubConnection(schema) }) }).parse(graphql.githubGraphqlRequest(query, { owner, name, cursor }));
    return result.repository[key];
  });
}

export function completeBoardLabels(id: string, initial: z.infer<typeof boardLabels>) {
  const nodes = connections.githubGraphqlPages(cursor => {
    if (cursor === null) return initial;
    const query = 'query($id:ID!,$cursor:String!){node(id:$id){...on Issue{id labels(first:20,after:$cursor){nodes{name} pageInfo{hasNextPage endCursor}}} ...on PullRequest{id labels(first:20,after:$cursor){nodes{name} pageInfo{hasNextPage endCursor}}}} rateLimit{cost remaining resetAt}}';
    return z.object({ node: z.object({ id: z.literal(id), labels: boardLabels }) }).parse(graphql.githubGraphqlRequest(query, { id, cursor })).node.labels;
  });
  return { nodes, pageInfo: { hasNextPage: false, endCursor: null } };
}
