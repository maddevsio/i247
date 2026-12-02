import { roleAgent } from './role-thread.ts';
import { runtime } from '../shared.ts';
import { observationOperations } from './observation.ts';

const reading = Schema.Struct({
  stopped: Schema.Boolean,
  blocker: Schema.NullOr(Schema.Struct({ id: Schema.String, issue: Schema.Number, report: Schema.String })),
});

export function deliverManagementBlockers(paths: typeof runtime.Type, run: string, role: string, thread: T3Thread, waitMs: number) {
  return Effect.gen(function* () {
    for (let ordinal = 1; ; ordinal++) {
      const key = `blockers-${ordinal}`;
      const observation = yield* T3.step(key, { returns: reading }, Effect.tryPromise(async () =>
        (await observationOperations(paths.runtimeRoot)).readManagementBlocker(paths.configPath, run, role)));
      if (observation.stopped) return;
      if (observation.blocker && (yield* deliverBlocker(paths, key, run, role, thread, observation.blocker))) continue;
      yield* T3.wait(`${key}-wait`, { returns: Schema.String, timeout: `${waitMs} millis` });
    }
  });
}

function* deliverBlocker(paths: typeof runtime.Type, key: string, run: string, role: string,
  thread: T3Thread, blocker: NonNullable<typeof reading.Type.blocker>) {
  const current = yield* Effect.tryPromise(async () =>
    (await observationOperations(paths.runtimeRoot)).readManagementBlocker(paths.configPath, run, role));
  if (current.stopped || current.blocker?.id !== blocker.id) return false;
  const result = yield* roleAgent(`${key}-report`, {
    thread,
    brief: `Blocker ID ${blocker.id}, issue #${blocker.issue}. A repeated ID is the same blocker. The queue released the slot. Review this recorded report and confirm receipt: ${JSON.stringify(blocker.report)}`,
    returns: Schema.Struct({ received: Schema.Boolean }),
  });
  if (result.outcome !== 'done' || !result.value.received) return false;
  return yield* T3.step(`${key}-acknowledge`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await observationOperations(paths.runtimeRoot)).acknowledgeManagementRolePass(paths.configPath, run, role, blocker.id)));
}
