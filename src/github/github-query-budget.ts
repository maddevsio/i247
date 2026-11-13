import { Kind, parse, visit, type SelectionSetNode } from 'graphql';
import { VerbRefusal } from '../cli/verb-refusal.js';

// Owned queries deliberately avoid these deprecated spellings on every type.
// Reviewed against GitHub breaking-changes 2026-11-13; fullDatabaseId or opaque id replaces databaseId.
const removedFields = new Set(['databaseId', 'projectCards', 'projectColumnName', 'timeline', 'viewerRelevantRepositories', 'viewerCanSubscribe', 'viewerSubscription']);

export function graphqlBudget(query: string) {
  const document = parse(query);
  visit(document, { Field(node) {
    if (removedFields.has(node.name.value)) throw new VerbRefusal(`Deprecated GraphQL field: ${node.name.value}`);
  } });
  const counts = { connections: 0, nodes: 0 };
  for (const definition of document.definitions) {
    if (definition.kind !== Kind.OPERATION_DEFINITION) throw new VerbRefusal('Owned GraphQL queries must inline fragments');
    countSelections(definition.selectionSet, 1, counts);
  }
  if (counts.nodes > 500000) throw new VerbRefusal('GraphQL query exceeds 500000 nodes');
  return { nodes: counts.nodes, cost: Math.max(1, Math.round(counts.connections / 100)) };
}

function countSelections(set: SelectionSetNode, parents: number, counts: { nodes: number; connections: number }) {
  for (const node of set.selections) {
    if (node.kind === Kind.FRAGMENT_SPREAD) throw new VerbRefusal('Owned GraphQL queries must inline fragments');
    if (node.kind === Kind.INLINE_FRAGMENT) { countSelections(node.selectionSet, parents, counts); continue; }
    const argument = node.arguments?.find(arg => ['first', 'last'].includes(arg.name.value));
    if (!argument && node.selectionSet?.selections.some(child => child.kind === Kind.FIELD && ['nodes', 'edges'].includes(child.name.value))) throw new VerbRefusal('GraphQL connection requires first/last');
    let children = parents;
    if (argument) {
      if (argument.value.kind !== Kind.INT) throw new VerbRefusal('GraphQL connection limits must be integer literals');
      const size = Number(argument.value.value);
      if (size < 1 || size > 100) throw new VerbRefusal('GraphQL connection limits must be 1..100');
      counts.connections += parents;
      children *= size;
      counts.nodes += children;
    }
    if (node.selectionSet) countSelections(node.selectionSet, children, counts);
  }
}

export function prepareGraphqlQuery(query: string, mutation: boolean) {
  graphqlBudget(query);
  if (!mutation && !/\brateLimit\s*\{/.test(query)) return query.replace(/}\s*$/, ' rateLimit{cost remaining resetAt}}');
  return query;
}
