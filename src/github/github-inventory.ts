import rows from './github-inventory.json' with { type: 'json' };
import type { CliContext } from '../cli/cli-input.js';
import { requireCliOptions } from '../cli/cli-input.js';

/** Concrete reviewed scenarios share their exact transport/cost signatures with tests. */
export function showGithubInventory(context: CliContext) {
  requireCliOptions(context, [], ['config', 'format'], 'github-inventory accepts config and format only');
  context.output(rows, () => ['verb | REST requests | GraphQL requests | core cost | GraphQL points (estimate) | secondary points | scenario',
    ...rows.map(row => `${row.verb} | ${row.REST} | ${row.GraphQL} | ${row.coreCost}${row.coreUnknown ? '+unknown' : ''} | ${row.graphqlCost}${row.graphqlUnknown ? '+unknown' : ''} (${row.estimatedGraphqlCost}) | ${row.secondaryCost} | ${row.scenario}`),
    'Counts are fixture scenarios, not universal maxima. Opaque CLI/pagination costs are lower bounds; child CLI budgets are separate.'].join('\n') + '\n');
}
