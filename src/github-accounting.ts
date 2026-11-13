import { AsyncLocalStorage } from 'node:async_hooks';
import { githubRequest } from './github-request.ts';

const commands = new AsyncLocalStorage<{ calls: number; rest: number; graphql: number; writes: number; points: number; unknown: boolean; coreCost: number; coreUnknown: boolean; estimatedPoints: number; secondaryCost: number; viewer?: string }>();

export function commandAccounting() { return commands.getStore(); }

/** Count requests separately from GraphQL primary points, including failed attempts. */
export function countGithubCall(command: string, args: readonly string[], input?: string) {
  const counts = commands.getStore();
  if (command !== 'gh' || !counts) return;
  counts.calls++;
  const request = githubRequest(args, input);
  if (request.transport === 'GraphQL') {
    counts.graphql++;
    if (request.opaque) counts.unknown = true;
  } else {
    counts.rest++;
    if (request.opaque) counts.coreUnknown = true;
    else if (!request.quotaFree) counts.coreCost++;
  }
  counts.secondaryCost += request.mutation ? 5 : 1;
  if (request.mutation) counts.writes++;
}

export function recordGraphqlCost(cost: unknown) {
  const counts = commands.getStore();
  if (!counts) return;
  if (typeof cost === 'number' && Number.isSafeInteger(cost) && cost >= 0) counts.points += cost;
  else counts.unknown = true;
}

/** Each invocation owns counters and viewer reuse, including asynchronous completion. */
export function withGithubCommand(action: () => void | Promise<void>) {
  return commands.run({ calls: 0, rest: 0, graphql: 0, writes: 0, points: 0, unknown: false, coreCost: 0, coreUnknown: false, estimatedPoints: 0, secondaryCost: 0 }, () => {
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

export function recordGraphqlBudget(cost: number) {
  const counts = commands.getStore();
  if (counts) counts.estimatedPoints += cost;
}
