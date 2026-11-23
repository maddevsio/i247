export const secondaryMutationPoints = 5;

export type GithubRequest = { transport: 'REST' | 'GraphQL'; mutation: boolean; opaque: boolean; quotaFree: boolean };

/** Describe the actual CLI boundary; opaque CLI internals are never declared free. */
export function githubRequest(args: readonly string[], input = ''): GithubRequest {
  const api = args[0] === 'api';
  const graphql = args.includes('graphql') || args[0] === 'pr' && args[1] === 'merge' || args[0] === 'issue' && args[1] === 'close';
  const mutation = api ? apiMutation(args, graphql, input)
    : ['merge', 'close'].includes(args[1]) || args[0] === 'workflow' && args[1] === 'run';
  return { transport: graphql ? 'GraphQL' : 'REST', mutation, opaque: !api || args.includes('--paginate'), quotaFree: api && args.includes('rate_limit') };
}
function apiMutation(args: readonly string[], graphql: boolean, input: string): boolean {
  if (graphql) return graphqlMutation(input);
  return args.includes('--method') && !args.includes('GET');
}

function graphqlMutation(input: string) {
  try { return /^\s*mutation\b/.test((JSON.parse(input) as { query: string }).query); }
  catch { return /^\s*mutation\b/.test(input); }
}
