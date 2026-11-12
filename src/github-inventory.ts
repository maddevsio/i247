import rows from './github-inventory.json' with { type: 'json' };
import type { CliContext } from './cli-input.js';
import { requireCliOptions } from './cli-input.js';

/** Reviewed budget fixtures, not live calls or an assertion that variable work is free. */
export function showGithubInventory(context: CliContext) {
  requireCliOptions(context, [], ['format'], 'github-inventory accepts format only');
  context.output(rows, () => ['verb | REST requests | GraphQL requests | core cost | GraphQL points | scenario',
    ...rows.map(row => `${row.verb} | ${row.REST ?? 'variable'} | ${row.GraphQL} | ${row.coreCost ?? 'variable'} | ${row.graphqlCost ?? 'unknown'} | ${row.scenario}`)].join('\n') + '\n');
}
