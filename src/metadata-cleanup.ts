import { z } from 'zod';
import { githubGraphqlRequest } from './github-graphql.js';
import { nativeCost } from './native-schema.js';
import { migrationSource, completeMigrationLabels, type MigrationSource } from './metadata-source.js';
import type { MigrationManifest } from './metadata-plan.js';
import { readBodyState, refusePendingPublication } from './github-body.js';
import { VerbRefusal } from './verb-refusal.js';

export function observeMigrationSource(id: string) {
  const query = 'query($id:ID!){node(id:$id){... on Issue{id number body state updatedAt labels(first:10){nodes{id name} pageInfo{hasNextPage endCursor}}}} rateLimit{cost remaining resetAt}}';
  const source = z.object({ node: migrationSource, rateLimit: nativeCost }).parse(githubGraphqlRequest(query, { id })).node;
  return completeMigrationLabels(source);
}

function labelIds(labels: MigrationSource['labels']['nodes']) { return labels.map(label => label.id).sort(); }

/** Body cleanup is deliberately last. Historical requirements remain until each owner reconciles. */
export function cleanupMigration(item: MigrationManifest['items'][number], repository: string, rollback: boolean) {
  const source = observeMigrationSource(item.id);
  if (source.id !== item.id || source.number !== item.number || source.state !== 'OPEN') throw new VerbRefusal('Migration source changed; reconcile the approved plan');
  const { expectedBody, targetBody, beforeLabels, afterLabels } = cleanupValues(item, rollback);
  const sameLabels = (labels: typeof afterLabels) => JSON.stringify(labelIds(source.labels.nodes)) === JSON.stringify(labelIds(labels));
  if ((source.body ?? '') === targetBody && sameLabels(afterLabels)) return false;
  if ((source.body ?? '') !== expectedBody || !sameLabels(beforeLabels)) throw new VerbRefusal('Migration source changed; reconcile the approved plan');
  refusePendingPublication(readBodyState(source.body ?? '', `https://github.com/${repository}/issues/${item.number}`));
  const query = `mutation($id:ID!,$body:String!){change:updateIssue(input:{id:$id,body:$body,labelIds:${JSON.stringify(afterLabels.map(label => label.id))}}){clientMutationId}}`;
  z.object({ change: z.object({ clientMutationId: z.string().nullable() }) }).parse(githubGraphqlRequest(query, { id: item.id, body: targetBody }));
  const after = observeMigrationSource(item.id);
  if ((after.body ?? '') !== targetBody || JSON.stringify(labelIds(after.labels.nodes)) !== JSON.stringify(labelIds(afterLabels))) throw new VerbRefusal('Migration cleanup readback mismatch; retry the same plan explicitly');
  return true;
}

function cleanupValues(item: MigrationManifest['items'][number], rollback: boolean) {
  const cleanLabels = item.beforeLabels.filter(label => !item.removeLabels.includes(label.name));
  return { expectedBody: rollback ? item.afterBody : item.beforeBody, targetBody: rollback ? item.beforeBody : item.afterBody,
    beforeLabels: rollback ? cleanLabels : item.beforeLabels, afterLabels: rollback ? item.beforeLabels : cleanLabels };
}

export function verifyMigrationCleanup(item: MigrationManifest['items'][number], rollback: boolean) {
  const source = observeMigrationSource(item.id);
  const { targetBody, afterLabels } = cleanupValues(item, rollback);
  if (source.state !== 'OPEN' || (source.body ?? '') !== targetBody || JSON.stringify(labelIds(source.labels.nodes)) !== JSON.stringify(labelIds(afterLabels))) throw new VerbRefusal('Migration completed source drifted; reconcile before claiming completion');
}
