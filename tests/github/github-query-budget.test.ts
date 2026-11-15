import { lintOwnedQuery } from '../fixtures/graphql-query-policy.js';
import { expect, it } from 'vitest';
import { graphqlBudget, prepareGraphqlQuery } from '../../src/github/github-query-budget.js';
import { boardQuery, boardSuiteFields } from '../../src/board/board-query.js';

it('bounds a 100-candidate query by connections and nodes, rather than HTTP request count', () => {
  const query = `query{repository{pullRequests(first:100){nodes{commit{${boardSuiteFields}}}}}}`;
  expect(graphqlBudget(query)).toEqual({ cost: 6, nodes: 5600 });
  lintOwnedQuery(boardQuery);
  expect(graphqlBudget(boardQuery)).toEqual({ cost: 11, nodes: 10300 });
  expect(prepareGraphqlQuery('query{viewer{login}}', false)).toContain('rateLimit{cost remaining resetAt}');
  expect(prepareGraphqlQuery('mutation{change{id}}', true)).toBe('mutation{change{id}}');
  expect(prepareGraphqlQuery(boardQuery, false)).toBe(boardQuery);
});
it.each(['databaseId', 'projectCards', 'timeline', 'viewerSubscription'])('rejects aliased deprecated field %s', field => {
  expect(() => lintOwnedQuery(`query{node{id disguise:${field}}}`)).toThrow('Deprecated GraphQL field');
  expect(graphqlBudget(`query{node{id fullDatabaseId}}`).cost).toBe(1);
});
it.each(['query{a{nodes{id}}}', 'query{a(first:101){id}}', 'query{a(first:0){id}}', 'query($n:Int!){a(first:$n){id}}', 'query{a(first:100){b(first:100){c(first:100){id}}}}'])('refuses unsafe resource shape %s', query => {
  expect(() => lintOwnedQuery(query)).toThrow('GraphQL');
});
it('refuses fragment definitions and spreads rather than undercounting their fanout', () => {
  expect(() => lintOwnedQuery('fragment Details on User{id}')).toThrow('inline fragments');
  expect(() => lintOwnedQuery('query{...Details}')).toThrow('inline fragments');
});
