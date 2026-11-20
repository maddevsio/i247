import { z } from 'zod';
import { githubNumberSchema } from '../model/github-number.js';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { nativeConnection, nativeCost } from './native-schema.js';
import { githubGraphqlPages } from '../github/github-graphql-pagination.js';

const nativeIssueNumber = githubNumberSchema.safe();
const nativeIssueNodeResponse = z.object({ repository: z.record(z.string(), z.unknown()), rateLimit: nativeCost });

/** Bounded issue inventory for native priority observation. */
export function nativeIssuePages<T extends z.ZodType>(repository: string, fields: string, schema: T) {
  const [owner, name] = repository.split('/');
  return githubGraphqlPages(cursor => {
    const query = `query($owner:String!,$name:String!${cursor ? ',$cursor:String!' : ''}){repository(owner:$owner,name:$name){issues(first:10,states:OPEN${cursor ? ',after:$cursor' : ''}){nodes{${fields}} pageInfo{hasNextPage endCursor}}} rateLimit{cost remaining resetAt}}`;
    const result = z.object({ repository: z.object({ issues: nativeConnection(schema) }), rateLimit: nativeCost }).parse(githubGraphqlRequest(query, { owner, name, ...(cursor ? { cursor } : {}) }));
    return result.repository.issues;
  });
}

export function nativeIssueNode<T extends z.ZodType>(repository: string, number: number, fields: string, schema: T) {
  const [owner, name] = repository.split('/');
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issue(number:${nativeIssueNumber.parse(number)}){${fields}}} rateLimit{cost remaining resetAt}}`;
  const result = nativeIssueNodeResponse.parse(githubGraphqlRequest(query, { owner, name }));
  return schema.parse(result.repository.issue);
}
