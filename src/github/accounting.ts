import { AsyncLocalStorage } from 'node:async_hooks';
import { githubRequest, secondaryMutationPoints } from './request.ts';

const operationLabelArgumentLimit = 3;

const commands = new AsyncLocalStorage<{ calls: number; rest: number; graphql: number; writes: number; coreWrites: number; graphqlWrites: number; pendingCosts: number; points: number; unknown: boolean; coreCost: number; coreUnknown: boolean; estimatedPoints: number; secondaryCost: number; writeLog: { operation: string; outcome: string }[]; viewer?: string }>();

export function commandAccounting() { return commands.getStore(); }

/** Count requests separately from GraphQL primary points, including failed attempts. */
export function countGithubCall(command: string, args: readonly string[], input?: string) {
  const counts = commands.getStore();
  if (command !== 'gh' || !counts) return;
  counts.calls++;
  const request = githubRequest(args, input);
  if (request.transport === 'GraphQL') {
    counts.graphql++;
    counts.pendingCosts++;
    if (request.mutation) counts.graphqlWrites++;
    if (request.opaque) counts.unknown = true;
  } else {
    counts.rest++;
    if (request.mutation) counts.coreWrites++;
    if (request.opaque) counts.coreUnknown = true;
    else if (!request.quotaFree) counts.coreCost++;
  }
  counts.secondaryCost += request.mutation ? secondaryMutationPoints : 1;
  if (!request.mutation) return;
  counts.writes++;
  const entry = { operation: args[0] === 'api' ? `${args[args.indexOf('--method') + 1]} ${args[1]}` : args.slice(0, operationLabelArgumentLimit).join(' '), outcome: 'attempted (outcome unknown)' };
  counts.writeLog.push(entry);
  return entry;
}

export function recordGraphqlCost(cost: unknown) {
  const counts = commands.getStore();
  if (!counts) return;
  if (counts.pendingCosts > 0) counts.pendingCosts--;
  if (typeof cost === 'number' && Number.isSafeInteger(cost) && cost >= 0) counts.points += cost;
  else counts.unknown = true;
}

/** Each invocation owns counters and viewer reuse, including asynchronous completion. */
export function withGithubCommand(action: () => void | Promise<void>) {
  return commands.run({ calls: 0, rest: 0, graphql: 0, writes: 0, coreWrites: 0, graphqlWrites: 0, pendingCosts: 0, points: 0, unknown: false, coreCost: 0, coreUnknown: false, estimatedPoints: 0, secondaryCost: 0, writeLog: [] }, () => {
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

type SnapshotValue = number | 'unknown';
export type GithubAccountingSnapshot = Readonly<{
  calls: SnapshotValue; writes: SnapshotValue;
  core: Readonly<{ calls: SnapshotValue; writes: SnapshotValue }>;
  graphql: Readonly<{ calls: SnapshotValue; writes: SnapshotValue; points: SnapshotValue }>;
}>;

/** Detached observations never expose the mutable command store or infer an unobserved cost. */
export function githubAccountingSnapshot(): GithubAccountingSnapshot {
  const counts = commands.getStore();
  return Object.freeze({
    calls: counts?.calls ?? 'unknown', writes: counts?.writes ?? 'unknown',
    core: Object.freeze({ calls: counts?.rest ?? 'unknown', writes: counts?.coreWrites ?? 'unknown' }),
    graphql: Object.freeze({ calls: counts?.graphql ?? 'unknown', writes: counts?.graphqlWrites ?? 'unknown',
      points: snapshotPoints(counts) }),
  });
}

function snapshotPoints(counts: ReturnType<typeof commandAccounting>): SnapshotValue {
  return counts && !counts.unknown && counts.pendingCosts === 0 ? counts.points : 'unknown';
}

type AppIdentity = { login: string; token: string; privateKeyVariable?: string };
const identity = new AsyncLocalStorage<AppIdentity | null>();

export function withGithubApp<T>(app: AppIdentity | null, operation: () => T): T {
  return identity.run(app, operation);
}

export function appLogin() {
  return identity.getStore()?.login;
}

export function githubEnvironment(env: NodeJS.ProcessEnv | undefined) {
  const app = identity.getStore();
  if (!app) return env;
  const environment = { ...env ?? process.env };
  delete environment.GH_DEBUG;
  if (app.privateKeyVariable) delete environment[app.privateKeyVariable];
  return { ...environment, GH_HOST: 'github.com', GH_TOKEN: app.token };
}
