import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import { nativeConnection, nativeCost } from './native-schema.js';
import { VerbRefusal } from './verb-refusal.js';

/** Reusable connection traversal; duplicate/null cursors must never look like a complete list. */
export function nativePages<T>(fetch: (cursor: string | null) => { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }) {
  const nodes: T[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const result = fetch(cursor);
    nodes.push(...result.nodes);
    cursor = result.pageInfo.hasNextPage ? result.pageInfo.endCursor : null;
    if (result.pageInfo.hasNextPage && (!cursor || seen.has(cursor))) throw new VerbRefusal('Native metadata pagination stalled; retry observation');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return nodes;
}

/** Shared issue inventory shape for native observation and the one-time source import. */
export function nativeIssuePages<T extends z.ZodType>(repository: string, fields: string, schema: T, openOnly: boolean) {
  const [owner, name] = repository.split('/');
  return nativePages(cursor => {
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
