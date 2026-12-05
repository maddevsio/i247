import { requireGithubIdentity } from '../github/response-identity.js';
import { z } from 'zod';
import * as graphql from '../github/github-graphql.js';
import * as connections from '../github/github-graphql-pagination.js';
import { boardLabels } from './board-graphql-schema.js';

const repositoryPage = z.object({ repository: z.object({}).catchall(z.unknown()) });

/** Board query shapes use the same traversal as native metadata observations. */
type Page<T> = { nodes: T[]; pageInfo: z.infer<typeof connections.githubPage> };

export function boardPages<T>(repository: string, key: string, selection: string, parse: (value: unknown) => Page<T>, initial: Page<T>) {
  const [owner, name] = repository.split('/');
  return connections.githubGraphqlPages(cursor => {
    if (cursor === null) return initial;
    const query = `query($owner:String!,$name:String!,$cursor:String!){repository(owner:$owner,name:$name){${selection}} rateLimit{cost remaining resetAt}}`;
    const result = repositoryPage.parse(graphql.githubGraphqlRequest(query, { owner, name, cursor }));
    return parse(result.repository[key]);
  });
}

const boardLabelPage = z.object({ node: z.object({ id: z.string(), labels: boardLabels }) });

export function completeBoardLabels(id: string, initial: z.infer<typeof boardLabels>) {
  const nodes = connections.githubGraphqlPages(cursor => {
    if (cursor === null) return initial;
    const query = 'query($id:ID!,$cursor:String!){node(id:$id){...on Issue{id labels(first:20,after:$cursor){nodes{name} pageInfo{hasNextPage endCursor}}} ...on PullRequest{id labels(first:20,after:$cursor){nodes{name} pageInfo{hasNextPage endCursor}}}} rateLimit{cost remaining resetAt}}';
    const { node } = boardLabelPage.parse(graphql.githubGraphqlRequest(query, { id, cursor }));
    requireGithubIdentity('node ID', node.id, id);
    return node.labels;
  });
  return { nodes, pageInfo: { hasNextPage: false, endCursor: null } };
}
