import { z } from 'zod';
import { githubNumberSchema } from '../model/github-number.js';
import { githubGraphqlRequest } from '../github/github-graphql.js';
import { nativeCost } from './native-schema.js';

const nativeIssueNodeResponse = z.object({ repository: z.record(z.string(), z.unknown()), rateLimit: nativeCost });

export function nativeIssueNode<T extends z.ZodType>(repository: string, number: number, fields: string, schema: T) {
  const [owner, name] = repository.split('/');
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issue(number:${githubNumberSchema.parse(number)}){${fields}}} rateLimit{cost remaining resetAt}}`;
  const result = nativeIssueNodeResponse.parse(githubGraphqlRequest(query, { owner, name }));
  return schema.parse(result.repository.issue);
}
