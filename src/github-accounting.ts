import { AsyncLocalStorage } from 'node:async_hooks';

const commands = new AsyncLocalStorage<{ calls: number; rest: number; graphql: number; writes: number; points: number; unknown: boolean; viewer?: string }>();

export function commandAccounting() { return commands.getStore(); }

/** Count requests separately from GraphQL primary points, including failed attempts. */
export function countGithubCall(command: string, args: readonly string[], input?: string) {
  const counts = commands.getStore();
  if (command !== 'gh' || !counts) return;
  counts.calls++;
  const graphql = graphqlTransport(args);
  if (graphql && !args.includes('graphql')) counts.unknown = true;
  if (graphql) counts.graphql++; else counts.rest++;
  const mutation = requestMutation(args, input, graphql);
  if (mutation) counts.writes++;
}

export function recordGraphqlCost(cost: unknown) {
  const counts = commands.getStore();
  if (!counts) return;
  if (typeof cost === 'number' && Number.isSafeInteger(cost) && cost >= 0) counts.points += cost;
  else counts.unknown = true;
}

/** Each invocation owns counters and viewer reuse, including asynchronous completion. */
export function withGithubCommand(action: () => void | Promise<void>) {
  return commands.run({ calls: 0, rest: 0, graphql: 0, writes: 0, points: 0, unknown: false }, () => {
    const report = () => {
      const c = commands.getStore()!;
      process.stderr.write(`github calls: ${c.calls} (writes ${c.writes}) · REST ${c.rest} · GraphQL ${c.graphql} · graphql points: ${c.points}${c.unknown ? '+unknown' : ''}\n`);
    };
    try {
      const result = action();
      if (result) return result.finally(report);
    } catch (error) { report(); throw error; }
    report();
  });
}

function graphqlTransport(args: readonly string[]) {
  return args.includes('graphql') || (args[0] === 'pr' && args[1] === 'merge') || (args[0] === 'issue' && args[1] === 'close');
}
function requestMutation(args: readonly string[], input: string | undefined, graphql: boolean) {
  if (graphql) return args[0] !== 'api' || /\bmutation\b/.test(input ?? '');
  return args[0] === 'api' ? args.includes('--method') && !args.includes('GET') : args[1] === 'merge' || args[1] === 'close';
}
