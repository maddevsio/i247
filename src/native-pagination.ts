import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import { nativeConnection, nativeCost } from './native-schema.js';
import { githubGraphqlPages } from './github-graphql-pagination.js';

/** Shared issue inventory shape for native observation and the one-time source import. */
export function nativeIssuePages<T extends z.ZodType>(repository: string, fields: string, schema: T, openOnly: boolean) {
  const [owner, name] = repository.split('/');
  return githubGraphqlPages(cursor => {
    const query = `query($owner:String!,$name:String!${cursor ? ',$cursor:String!' : ''}){repository(owner:$owner,name:$name){issues(first:10${openOnly ? ',states:OPEN' : ''}${cursor ? ',after:$cursor' : ''}){nodes{${fields}} pageInfo{hasNextPage endCursor}}} rateLimit{cost remaining resetAt}}`;
    const result = z.object({ repository: z.object({ issues: nativeConnection(schema) }), rateLimit: nativeCost }).parse(githubGraphqlRequest(query, { owner, name, ...(cursor ? { cursor } : {}) }));
    return result.repository.issues;
  });
}

export function nativeIssueNode<T extends z.ZodType>(repository: string, number: number, fields: string, schema: T) {
  const [owner, name] = repository.split('/');
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issue(number:${z.number().int().positive().safe().parse(number)}){${fields}}} rateLimit{cost remaining resetAt}}`;
  const result = z.object({ repository: z.record(z.string(), z.unknown()), rateLimit: nativeCost }).parse(githubGraphqlRequest(query, { owner, name }));
  return schema.parse(result.repository.issue);
}
