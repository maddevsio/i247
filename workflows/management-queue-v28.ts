import { attemptQueuedDelivery, candidateReceipt } from './management-delivery.ts';
import { observationOperations } from './management-observation.ts';
import { task } from './task-implementation-v4/task.ts';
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
      if (selected.assignment && !(yield* runQueuedTask(lane, round, selected.assignment))) return 'STOP is active';
      cursor = selected.cursor;
      if (!selected.assignment && cursor === null) {
        const checkpoint = selected.failure ? 'observation-failed' : 'wait';
        yield* T3.wait(`${round}-${checkpoint}`, { returns: Schema.String, timeout: `${lane.waitMs} millis` });
      }
    }
  });
}

function* runQueuedTask(lane: Lane, round: string, assignment: typeof scope.Type) {
  const { configPath, runtimeRoot, launcherPath } = lane;
  const finished = yield* T3.invoke(`run-queued-task-${assignment.issue}`, task, { configPath, runtimeRoot, launcherPath, assignment }, { key: assignment.run });
  if (finished.outcome === 'completed') {
    if (!(yield* deliverAcceptedCandidate(lane, round, assignment, finished.value))) return false;
  } else {
    const reason = finished.reason;
    yield* T3.step(`${round}-report-blocker`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
      (await observationOperations(runtimeRoot)).recordManagementTaskOutcome(configPath, assignment, { reason })));
  }
  yield* T3.step(`${round}-release`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await taskOperations(lane.runtimeRoot)).releaseManagementQueueSlot(lane.configPath, assignment)));
  return true;
}

function* deliverAcceptedCandidate(lane: Lane, round: string, assignment: typeof scope.Type, candidate: typeof candidateReceipt.Type) {
  // T3 retains the completed child result and each attempt. Keep this slot until guarded delivery succeeds.
  for (let attempt = 1; ; attempt++) {
    const step = `${round}-deliver-${attempt}`;
    const stopped = yield* T3.step(`${step}-stop`, { returns: Schema.Boolean }, Effect.tryPromise(async () => {
      const operations = await observationOperations(lane.runtimeRoot);
      return (await operations.readManagementRolePass(lane.configPath, lane.run, lane.role)).stopped;
    }));
    if (stopped) return false;
    const reason = yield* attemptQueuedDelivery(step, lane, assignment, candidate, lane.role, lane.coordinator);
    if (reason === null) return true;
    yield* T3.wait(`${step}-retry`, { returns: Schema.String, timeout: `${lane.waitMs} millis` });
  }
}
