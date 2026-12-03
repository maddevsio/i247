import { expect } from 'vitest';
import { commandAccounting, withGithubCommand } from '../../src/github/github-accounting.js';
import rows from '../../src/github/github-inventory.json' with { type: 'json' };

/** Exercise the owning command; observations come from the actual shared boundary. */
export function assertBudget<T>(scenario: string, action: () => T): T {
  let counts: NonNullable<ReturnType<typeof commandAccounting>>;
  let result: T;
  const complete = withGithubCommand(() => {
    counts = commandAccounting()!;
    result = action();
    return result instanceof Promise ? result.then(() => {}) : undefined;
  });
  const check = () => {
    const c = counts!;
    const measured = { REST: c.rest, GraphQL: c.graphql, coreCost: c.coreCost, coreUnknown: c.coreUnknown,
      graphqlCost: c.points, graphqlUnknown: c.unknown, estimatedGraphqlCost: c.estimatedPoints, secondaryCost: c.secondaryCost, writes: c.writes };
    expect(rows.find(row => row.scenario === scenario), scenario).toMatchObject(measured);
  };
  if (complete) return complete.then(() => { check(); return result; }) as T;
  check(); return result!;
}
