import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

export const githubPage = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable().default(null) });
const connectionPage = z.object({ pageInfo: githubPage });

/** Specialize the shared cursor envelope when declaring each query schema. */
export const githubConnection = <T extends z.ZodType>(node: T) => connectionPage.extend({ nodes: node.array() });
export const githubCompleteConnection = <T extends z.ZodType>(node: T) => githubConnection(node).refine(connection => !connection.pageInfo.hasNextPage, 'Incomplete GraphQL connection');

/** Reusable connection traversal; duplicate/null cursors must never look like a complete list. */
export function githubGraphqlPages<T>(observePage: (cursor: string | null) => { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }) {
  const nodes: T[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const result = observePage(cursor);
    nodes.push(...result.nodes);
    cursor = result.pageInfo.hasNextPage ? result.pageInfo.endCursor : null;
    if (result.pageInfo.hasNextPage && (!cursor || seen.has(cursor))) throw new VerbRefusal('GraphQL pagination stalled; retry observation');
    if (cursor) seen.add(cursor);
  } while (cursor);
  return nodes;
}
