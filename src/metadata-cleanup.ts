import { repositoryAlias } from './repository-alias.js';
import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import { nativeCost } from './native-schema.js';
import * as sources from './metadata-source.js';
import type { MigrationManifest } from './metadata-plan.js';
import { requireMigrationBodyWritable } from './metadata-authority.js';
import { withIssueWriter } from './issue-writer.js';
import { VerbRefusal } from './verb-refusal.js';

export function observeMigrationSource(id: string, repository: string) {
  const query = 'query($id:ID!){node(id:$id){... on Issue{id number body state updatedAt repository{nameWithOwner} labels(first:10){nodes{id name} pageInfo{hasNextPage endCursor}}}} rateLimit{cost remaining resetAt}}';
  const result = z.object({ node: sources.migrationSource.extend({ id: z.literal(id), repository: z.object({ nameWithOwner: z.string() }) }), rateLimit: nativeCost }).safeParse(githubGraphqlRequest(query, { id }));
  if (!result.success) throw new VerbRefusal('Migration source unavailable or identity mismatch');
  const source = result.data.node;
  if (repositoryAlias(source.repository.nameWithOwner).toLowerCase() !== repositoryAlias(repository).toLowerCase()) throw new VerbRefusal('Migration source repository mismatch');
  return sources.completeMigrationLabels(source);
}

function labelFacts(labels: sources.MigrationSource['labels']['nodes']) { return labels.map(({ id, name }) => ({ id, name })).sort((a, b) => a.id.localeCompare(b.id)); }

/** Body cleanup is deliberately last. Historical requirements remain until each owner reconciles. */
export function cleanupMigration(item: MigrationManifest['items'][number], repository: string, rollback: boolean) {
  return withIssueWriter(repository, item.number, () => cleanupWithinWriter(item, repository, rollback));
}

function cleanupWithinWriter(item: MigrationManifest['items'][number], repository: string, rollback: boolean) {
  const source = observeMigrationSource(item.id, repository);
  if (source.id !== item.id || source.number !== item.number || source.state !== 'OPEN') throw new VerbRefusal('Migration source changed; reconcile the approved plan');
  const { expectedBody, targetBody, beforeLabels, afterLabels } = cleanupValues(item, rollback);
  const sameLabels = (labels: typeof afterLabels) => JSON.stringify(labelFacts(source.labels.nodes)) === JSON.stringify(labelFacts(labels));
  if ((source.body ?? '') === targetBody && sameLabels(afterLabels)) return false;
  if ((source.body ?? '') !== expectedBody || !sameLabels(beforeLabels)) throw new VerbRefusal('Migration source changed; reconcile the approved plan');
  requireMigrationBodyWritable(source.body ?? '', `https://github.com/${repository}/issues/${item.number}`);
  const query = `mutation($id:ID!,$body:String!){change:updateIssue(input:{id:$id,body:$body,labelIds:${JSON.stringify(afterLabels.map(label => label.id))}}){clientMutationId}}`;
  z.object({ change: z.object({ clientMutationId: z.string().nullable() }) }).parse(githubGraphqlRequest(query, { id: item.id, body: targetBody }));
  const after = observeMigrationSource(item.id, repository);
  if ((after.body ?? '') !== targetBody || JSON.stringify(labelFacts(after.labels.nodes)) !== JSON.stringify(labelFacts(afterLabels))) throw new VerbRefusal('Migration cleanup readback mismatch; retry the same plan explicitly');
  return true;
}

function cleanupValues(item: MigrationManifest['items'][number], rollback: boolean) {
  const cleanLabels = item.beforeLabels.filter(label => !item.removeLabels.includes(label.name));
  return { expectedBody: rollback ? item.afterBody : item.beforeBody, targetBody: rollback ? item.beforeBody : item.afterBody,
    beforeLabels: rollback ? cleanLabels : item.beforeLabels, afterLabels: rollback ? item.beforeLabels : cleanLabels };
}

export function verifyMigrationCleanup(item: MigrationManifest['items'][number], rollback: boolean, repository: string) {
  const source = observeMigrationSource(item.id, repository);
  const { targetBody, afterLabels } = cleanupValues(item, rollback);
  if (source.number !== item.number || source.state !== 'OPEN' || (source.body ?? '') !== targetBody || JSON.stringify(labelFacts(source.labels.nodes)) !== JSON.stringify(labelFacts(afterLabels))) throw new VerbRefusal('Migration completed source drifted; reconcile before claiming completion');
}


export function preflightMigrationSource(item: MigrationManifest['items'][number], repository: string) {
  const source = observeMigrationSource(item.id, repository);
  requireMigrationBodyWritable(source.body ?? '', `https://github.com/${repository}/issues/${item.number}`);
  const bodyMatches = [item.beforeBody, item.afterBody].includes(source.body ?? '');
  const afterLabels = item.beforeLabels.filter(label => !item.removeLabels.includes(label.name));
  const labelsMatch = [item.beforeLabels, afterLabels].some(labels => JSON.stringify(labelFacts(source.labels.nodes)) === JSON.stringify(labelFacts(labels)));
  if (source.number !== item.number || source.state !== 'OPEN' || !bodyMatches || !labelsMatch) throw new VerbRefusal('Migration source changed since planning; reconcile before native writes');
}
