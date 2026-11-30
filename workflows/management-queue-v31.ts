import { candidateReceipt } from './management-delivery-v29.ts';
import { observationOperations } from './management-observation.ts';
import { task } from './task-implementation-v6/task.ts';
import { runtime, scope, taskOperations } from './v9/shared.ts';

const page = Schema.Struct({ stopped: Schema.Boolean, assignment: Schema.NullOr(scope), cursor: Schema.NullOr(Schema.String), failure: Schema.NullOr(Schema.String) });
type Lane = typeof runtime.Type & { run: string; project: string; waitMs: number; coordinator: T3Thread; role: string };

export function queueLanes(lane: Lane, capacity: number) {
  return Array.from({ length: capacity }, (_, slot) => consumeQueue(lane, slot + 1));
}

function consumeQueue(lane: Lane, slot: number) {
  return Effect.gen(function* () {
    let cursor: string | null = null;
    for (let pass = 1; ; pass++) {
      const round = `queue-${slot}-${pass}`;
      const selected: typeof page.Type = yield* T3.step(round, { returns: page }, Effect.tryPromise(async signal => {
        try {
          const operations = await taskOperations(lane.runtimeRoot);
          const result = await operations.claimManagementQueuePage(lane.configPath, { parent: lane.run, checkpoint: round, cursor, coordinator: lane.coordinator }, signal);
          return { ...result, failure: null };
        } catch (error) {
          return { stopped: false, assignment: null, cursor: null, failure: error instanceof Error ? error.message : 'Queue observation failed' };
        }
      }));
      if (selected.stopped) return 'STOP is active';
      if (selected.assignment) {
        const blocked = yield* runQueuedTask(lane, round, selected.assignment);
        if (blocked) return blocked;
      }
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
  const finished = yield* T3.invoke(`run-queued-task-${assignment.issue}`, task, { configPath, runtimeRoot, launcherPath, assignment, recheck: undefined }, { key: assignment.run });
  if (finished.outcome === 'completed') {
    const blocked = yield* deliverAcceptedCandidate(lane, round, assignment, finished.value);
    if (blocked) return blocked;
  } else {
    yield* reportBlocker(lane, round, assignment, finished.reason);
  }
  yield* T3.step(`${round}-release`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await taskOperations(lane.runtimeRoot)).releaseManagementQueueSlot(lane.configPath, assignment)));
  return null;
}

function reportBlocker(lane: Lane, round: string, assignment: typeof scope.Type, reason: string) {
  return T3.step(`${round}-report-blocker`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await observationOperations(lane.runtimeRoot)).recordManagementTaskOutcome(lane.configPath, assignment, { reason })));
}

function managementStopped(lane: Lane, step: string) {
  return T3.step(step, { returns: Schema.Boolean }, Effect.tryPromise(async () => {
    const operations = await observationOperations(lane.runtimeRoot);
    return (await operations.readManagementRolePass(lane.configPath, lane.run, lane.role)).stopped;
  }));
}

type Accepted = typeof candidateReceipt.Type & { ci: { base: string | null; tested: string | null } };
const deliveryResult = Schema.Struct({
  status: Schema.Union([Schema.Literal('delivered'), Schema.Literal('stale'), Schema.Literal('blocked')]),
  reason: Schema.NullOr(Schema.String),
});

function* deliverAcceptedCandidate(lane: Lane, round: string, assignment: typeof scope.Type, initial: Accepted) {
  let accepted = initial;
  for (let attempt = 1; ; attempt++) {
    const step = `${round}-deliver-${attempt}`;
    if (yield* managementStopped(lane, `${step}-stop`)) return 'STOP is active';
    const { base, tested } = accepted.ci;
    if (!base || !tested) return 'Accepted candidate has no exact CI revision';
    const approval = { base, tested };
    const selected = { assignment, candidate: accepted, approval };
    const staged = yield* stageDelivery(step, lane, selected);
    if (staged) yield* T3.wait(`${step}-collect`, { returns: Schema.String, timeout: '5 seconds' });
    const outcome = yield* deliver(step, lane, selected, staged);
    if (outcome.status === 'delivered') return null;
    if (outcome.status === 'stale') {
      const refreshed: { outcome: 'completed'; value: Accepted } | { outcome: 'stopped' | 'skipped' | 'cancelled'; reason: string }
        = yield* invokeRecheck(lane, assignment, accepted, attempt);
      if (refreshed.outcome !== 'completed') {
        if (yield* managementStopped(lane, `${step}-recheck-stop`)) return 'STOP is active';
        yield* reportBlocker(lane, round, assignment, refreshed.reason);
        return null;
      }
      accepted = refreshed.value;
      continue;
    }
    yield* T3.wait(`${step}-retry`, { returns: Schema.String, timeout: `${lane.waitMs} millis` });
  }
}

function invokeRecheck(lane: Lane, assignment: typeof scope.Type, candidate: typeof candidateReceipt.Type, ordinal: number) {
  const { configPath, runtimeRoot, launcherPath, project } = lane;
  return T3.invoke(`run-queued-recheck-${assignment.issue}-${ordinal}`, task, {
    configPath, runtimeRoot, launcherPath, assignment, recheck: { candidate, project, ordinal },
  }, { key: `${assignment.run}/recheck-${ordinal}` });
}

type Selected = { assignment: typeof scope.Type; candidate: typeof candidateReceipt.Type; approval: { base: string; tested: string } };

type BatchOperations = typeof import('../src/delivery/workflow-batch.js');

async function executeBatchStep<Method extends keyof BatchOperations>(method: Method, lane: Lane, selected: Selected, signal: AbortSignal) {
  const source = new URL('../runtime/workflow-check-process.js', lane.runtimeRoot);
  const { runWorkflowCheck } = await import(source.href) as typeof import('../src/runtime/workflow-check-process.js');
  const batch = new URL('../delivery/workflow-batch.js', lane.runtimeRoot);
  return runWorkflowCheck<Awaited<ReturnType<BatchOperations[Method]>>>(batch, method,
    [lane.configPath, { role: lane.role, sessionId: lane.coordinator.threadId }, selected], signal);
}

function stageDelivery(step: string, lane: Lane, selected: Selected) {
  return T3.step(`${step}-stage`, { returns: Schema.Boolean }, Effect.tryPromise(async signal =>
    executeBatchStep('stageAcceptedWorkflowDelivery', lane, selected, signal)));
}

function deliver(step: string, lane: Lane, selected: Selected, staged: boolean) {
  return T3.step(step, { returns: deliveryResult }, Effect.tryPromise(async signal => {
    try {
      const actor = { role: lane.role, sessionId: lane.coordinator.threadId };
      if (staged) return await executeBatchStep('deliverAcceptedWorkflowBatch', lane, selected, signal);
      const source = new URL('../delivery/workflow-delivery.js', lane.runtimeRoot);
      const { attemptAcceptedWorkflowDelivery } = await import(source.href) as typeof import('../src/delivery/workflow-delivery.js');
      return await attemptAcceptedWorkflowDelivery(lane.configPath, actor, selected, selected.approval, signal);
    } catch (error) {
      return { status: 'blocked' as const, reason: error instanceof Error ? error.message : 'Guarded delivery failed' };
    }
  }));
}
