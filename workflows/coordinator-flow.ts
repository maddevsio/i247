import { runtime } from './v9/shared.ts';
import { observationOperations } from './v20/roles.ts';

const observation = Schema.NullOr(Schema.Struct({
  stopped: Schema.Boolean, wouldWake: Schema.Array(Schema.Number), recorded: Schema.Array(Schema.Number),
}));

type FlowScope = typeof runtime.Type & { run: string; issue: number | undefined };

export function* observeCoordinatorReadiness(scope: FlowScope, round: string, recorded: readonly number[]) {
  const { configPath, runtimeRoot, run, issue } = scope;
  const result = yield* T3.step(`${round}-flow`, { returns: observation }, Effect.tryPromise(async () => {
    return (await observationOperations(runtimeRoot)).observeCoordinatorFlow(configPath, run, recorded, issue);
  }));
  if (!result) return { stopped: false, recorded };
  if (result.wouldWake.length) {
    yield* T3.step(`${round}-would-wake-coordinator`, {
      returns: Schema.Struct({ run: Schema.String, issues: Schema.Array(Schema.Number) }),
    }, Effect.tryPromise(async () => ({ run, issues: result.wouldWake })));
  }
  return result;
}

export function coordinatorFlowPasses(scope: FlowScope, waitMs: number, initial: readonly number[]) {
  return Effect.gen(function* () {
    let recorded = initial;
    for (let pass = 1; ; pass++) {
      const round = `coordinator-flow-pass-${pass}`;
      yield* T3.wait(`${round}-wait`, { returns: Schema.String, timeout: `${waitMs} millis` });
      const result = yield* observeCoordinatorReadiness(scope, round, recorded);
      if (result.stopped) return;
      recorded = result.recorded;
    }
  });
}
