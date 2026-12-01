import { candidateReceipt } from './management-delivery-v29.ts';
import { observationOperations } from './management-observation.ts';
import { task } from './task-implementation-v7/task.ts';
import { runtime, scope, taskOperations } from './v9/shared.ts';

const page = Schema.Struct({
  stopped: Schema.Boolean, candidates: Schema.Array(Schema.Number),
  triage: Schema.optional(Schema.Array(Schema.Number)),
  slots: Schema.NullOr(Schema.Number), cursor: Schema.NullOr(Schema.String),
});
type Lane = typeof runtime.Type & { run: string; project: string; waitMs: number; coordinator: T3Thread; supervisor: T3Thread; repository: string; role: string };

export function queuePasses(lane: Lane) {
  // One producer serializes selections. Admitted children own their slot until release.
  return Effect.awaitAllChildren(Effect.gen(function* () {
    let cursor: string | null = null;
    let outcome: T3Exit<string | null> | undefined;
    for (let pass = 1; ; pass++) {
      const round = `queue-${pass}`;
      const observed: typeof page.Type = yield* observeQueue(lane, round, cursor);
      if (outcome) return yield* outcome;
      if (observed.stopped) return 'STOP is active';
      if (observed.triage?.length) yield* routeIntake(lane, round, observed.triage);
      if (observed.slots && observed.candidates.length) {
        const selection = yield* selectQueue(lane, round, observed.candidates, observed.slots);
        for (const issue of observed.candidates.filter(candidate => selection?.value.issues.includes(candidate))) {
          const { assignment } = yield* admitIssue(lane, round, issue, observed, selection!.thread);
          if (!assignment) continue;
          yield* Effect.forkChild(Effect.gen(function* () {
            const work = Effect.gen(() => runQueuedTask(lane, `${round}-${issue}`, assignment));
            const exit = yield* Effect.exit(work);
            if (exit._tag === 'Failure' || exit.value) outcome = exit;
          }), { startImmediately: true });
        }
      }
      cursor = observed.cursor;
      if (cursor === null) yield* T3.wait(`${round}-wait`, { returns: Schema.String, timeout: `${lane.waitMs} millis` });
    }
  }));
}

function routeIntake(lane: Lane, round: string, issues: readonly number[]) {
  return T3.agent.try(`${round}-intake-triage`, {
    thread: lane.supervisor,
    brief: `These unapproved issues in ${lane.repository} need maintainer triage: ${JSON.stringify(issues)}. Surface only these issues in a brief report for the maintainer. Keep the pass read-only.`,
    returns: Schema.Struct({ report: Schema.String }),
  });
}

function observeQueue(lane: Lane, round: string, cursor: string | null) {
  return T3.step(round, { returns: page }, Effect.tryPromise(async signal => {
    try {
      const operations = await taskOperations(lane.runtimeRoot);
      return await operations.observeManagementQueue(lane.configPath, lane.run, cursor, signal);
    } catch {
      signal.throwIfAborted();
      return { stopped: false, candidates: [], slots: null, cursor: null, triage: undefined };
    }
  }));
}

function* selectQueue(lane: Lane, round: string, candidates: readonly number[], slots: number) {
  const choice = yield* T3.agent.try(`${round}-select`, {
    thread: lane.coordinator,
    brief: `Select up to ${slots} issues for implementation from these eligible candidates: ${JSON.stringify(candidates)}. Return the issue numbers as issues, or an empty array to defer. This step records your selection. The workflow handles admission and launch.`,
    returns: Schema.Struct({ issues: Schema.Array(Schema.Number) }),
  });
  return choice.outcome === 'done' ? choice : null;
}

const admission = Schema.Struct({ assignment: Schema.NullOr(scope), failure: Schema.NullOr(Schema.String) });

function admitIssue(lane: Lane, round: string, issue: number, observed: typeof page.Type, coordinator: T3Thread) {
  return T3.step(`${round}-admit-${issue}`, { returns: admission }, Effect.tryPromise(async signal => {
    const operations = await taskOperations(lane.runtimeRoot);
    const input = { parent: lane.run, step: `${round}-select`, candidates: observed.candidates, slots: observed.slots!, coordinator, issue };
    try {
      return { assignment: await operations.admitManagementQueueIssue(lane.configPath, input, signal), failure: null };
    } catch (error) {
      signal.throwIfAborted();
      return {
        assignment: operations.recoverManagementQueueIssue(lane.configPath, input),
        failure: error instanceof Error ? error.message : 'Queue admission failed',
      };
    }
  }));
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
