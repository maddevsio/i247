import { runtime } from './v9/shared.ts';
import { observationOperations } from './management-observation.ts';

const observation = Schema.NullOr(Schema.Struct({
  stopped: Schema.Boolean, wouldWake: Schema.Array(Schema.Number), recorded: Schema.Array(Schema.Number),
}));

type FlowScope = typeof runtime.Type & { run: string };

export function* observeCoordinatorReadiness(scope: FlowScope, round: string, recorded: readonly number[]) {
  const { configPath, runtimeRoot, run } = scope;
  // The diagnostic is part of the observation checkpoint, including its final STOP check.
  const result = yield* T3.step(`${round}-flow`, { returns: observation }, Effect.tryPromise(async () => {
    return (await observationOperations(runtimeRoot)).observeCoordinatorFlow(configPath, run, recorded);
  }));
  return result ?? { stopped: false, recorded };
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
