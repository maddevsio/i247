import { attemptQueuedDelivery } from './management-delivery.ts';
import { observationOperations } from './management-observation.ts';
import { task } from './task-implementation-v3/task.ts';
import { runtime, scope, taskOperations } from './v9/shared.ts';

const page = Schema.Struct({ stopped: Schema.Boolean, assignment: Schema.NullOr(scope), cursor: Schema.NullOr(Schema.String), failure: Schema.NullOr(Schema.String) });
type Lane = typeof runtime.Type & { run: string; waitMs: number; coordinator: T3Thread; role: string };

export function queueLanes(lane: Lane, capacity: number) {
  return Array.from({ length: capacity }, (_, slot) => consumeQueue(lane, slot + 1));
}

function consumeQueue(lane: Lane, slot: number) {
  return Effect.gen(function* () {
    let cursor: string | null = null;
    for (let pass = 1; ; pass++) {
      const round = `queue-${slot}-${pass}`;
      const selected: typeof page.Type = yield* T3.step(round, { returns: page }, Effect.tryPromise(async () => {
        try {
          const operations = await taskOperations(lane.runtimeRoot);
          const result = await operations.claimManagementQueuePage(lane.configPath, { parent: lane.run, checkpoint: round, cursor, coordinator: lane.coordinator });
          return { ...result, failure: null };
        } catch (error) {
          return { stopped: false, assignment: null, cursor: null, failure: error instanceof Error ? error.message : 'Queue observation failed' };
        }
      }));
      if (selected.stopped) return 'STOP is active';
      if (selected.assignment) yield* runQueuedTask(lane, round, selected.assignment);
      cursor = selected.cursor;
      if (!selected.assignment && cursor === null) {
        yield* T3.wait(`${round}-wait`, { returns: Schema.String, timeout: `${lane.waitMs} millis` });
      }
    }
  });
}

function* runQueuedTask(lane: Lane, round: string, assignment: typeof scope.Type) {
  const { configPath, runtimeRoot, launcherPath } = lane;
  const finished = yield* T3.invoke(`run-queued-task-${assignment.issue}`, task, { configPath, runtimeRoot, launcherPath, assignment }, { key: assignment.run });
  const reason = finished.outcome === 'completed'
    ? yield* attemptQueuedDelivery(`${round}-deliver`, lane, assignment, finished.value, lane.role, lane.coordinator)
    : finished.reason;
  if (reason) yield* T3.step(`${round}-report-blocker`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await observationOperations(lane.runtimeRoot)).recordManagementTaskOutcome(lane.configPath, assignment, { reason })));
  yield* T3.step(`${round}-release`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await taskOperations(lane.runtimeRoot)).releaseManagementQueueSlot(lane.configPath, assignment)));
}
