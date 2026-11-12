import { nativeIssuePages } from './native-pagination.js';
import { z } from 'zod';
import { nativeConnection, nativeCost } from './native-schema.js';
import { githubGraphqlRequest } from './github-graphql.js';
import { VerbRefusal } from './verb-refusal.js';

const labels = nativeConnection(z.object({ id: z.string(), name: z.string() }));
export const migrationSource = z.object({ id: z.string(), number: z.number().int().positive(), body: z.string().nullable(), state: z.enum(['OPEN', 'CLOSED']), updatedAt: z.iso.datetime(), labels });
export type MigrationSource = z.infer<typeof migrationSource>;

/** Migration inventories source text separately; this does not alter the shared board reader. */
export function migrationSources(repository: string) {
  const fields = 'id number body state updatedAt labels(first:10){nodes{id name} pageInfo{hasNextPage endCursor}}';
  return nativeIssuePages(repository, fields, migrationSource, true).map(completeMigrationLabels);
}

export function completeMigrationLabels(source: MigrationSource) {
  const seen = new Set<string>();
  while (source.labels.pageInfo.hasNextPage) {
    const cursor = source.labels.pageInfo.endCursor;
    if (!cursor || seen.has(cursor)) throw new VerbRefusal('Migration labels pagination stalled');
    seen.add(cursor);
    const query = 'query($id:ID!,$cursor:String!){node(id:$id){... on Issue{labels(first:10,after:$cursor){nodes{id name} pageInfo{hasNextPage endCursor}}}} rateLimit{cost remaining resetAt}}';
    const response = z.object({ node: z.object({ labels }), rateLimit: nativeCost }).parse(githubGraphqlRequest(query, { id: source.id, cursor }));
    source = { ...source, labels: { ...response.node.labels, nodes: [...source.labels.nodes, ...response.node.labels.nodes] } };
  }
  return source;
}
