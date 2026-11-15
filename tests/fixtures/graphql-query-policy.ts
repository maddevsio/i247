import { Kind, parse, visit } from 'graphql';
import { graphqlBudget } from '../../src/github/github-query-budget.js';

/** Source-owned queries are linted by tests rather than rejected while doing factory work. */
export function lintOwnedQuery(query: string) {
  const removed = new Set(['databaseId', 'projectCards', 'projectColumnName', 'timeline', 'viewerRelevantRepositories', 'viewerCanSubscribe', 'viewerSubscription']);
  const document = parse(query);
  visit(document, {
    FragmentDefinition() { throw new Error('Owned GraphQL queries must inline fragments'); },
    FragmentSpread() { throw new Error('Owned GraphQL queries must inline fragments'); },
    Field(node) {
      if (removed.has(node.name.value)) throw new Error(`Deprecated GraphQL field: ${node.name.value}`);
      const argument = node.arguments?.find(arg => ['first', 'last'].includes(arg.name.value));
      if (!argument && node.selectionSet?.selections.some(child => child.kind === Kind.FIELD && ['nodes', 'edges'].includes(child.name.value))) throw new Error('GraphQL connection requires first/last');
      if (argument && (argument.value.kind !== Kind.INT || Number(argument.value.value) < 1 || Number(argument.value.value) > 100)) throw new Error('GraphQL connection limits must be integer literals in 1..100');
    },
  });
  if (graphqlBudget(query).nodes > 500000) throw new Error('GraphQL query exceeds 500000 nodes');
}
