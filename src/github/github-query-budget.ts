const connectionsPerPoint = 100;

import { Kind, parse, type FieldNode, type IntValueNode, type OperationDefinitionNode, type SelectionSetNode } from 'graphql';
export function graphqlBudget(query: string) {
  const document = parse(query);
  const counts = { connections: 0, nodes: 0 };
  for (const definition of document.definitions) {
    countSelections((definition as OperationDefinitionNode).selectionSet, 1, counts);
  }
  return { nodes: counts.nodes, cost: Math.max(1, Math.round(counts.connections / connectionsPerPoint)) };
}

function countSelections(set: SelectionSetNode, parents: number, counts: { nodes: number; connections: number }) {
  for (const node of set.selections) {
    if (node.kind === Kind.INLINE_FRAGMENT) { countSelections(node.selectionSet, parents, counts); continue; }
    const field = node as FieldNode;
    const argument = field.arguments?.find(arg => ['first', 'last'].includes(arg.name.value));
    let children = parents;
    if (argument) {
      const size = Number((argument.value as IntValueNode).value);
      counts.connections += parents;
      children *= size;
      counts.nodes += children;
    }
    if (field.selectionSet) countSelections(field.selectionSet, children, counts);
  }
}

export function prepareGraphqlQuery(query: string, mutation: boolean) {
  if (!mutation && !/\brateLimit\s*\{/.test(query)) return query.replace(/}\s*$/, ' rateLimit{cost remaining resetAt}}');
  return query;
}
