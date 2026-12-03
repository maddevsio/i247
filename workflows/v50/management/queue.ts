import { notifyTerminalDelivery, terminalDeliveryProgress } from './delivery-notice.ts';
import { roleAgent } from './role-thread.ts';
import { candidateReceipt } from './delivery.ts';
import { observationOperations } from './observation.ts';
import { resumedCandidate, task } from '../task-implementation/task.ts';
import { savedForRestart, type CandidateProgress } from '../task-implementation/checkpoint.ts';
import { runtime, scope, taskOperations } from '../shared.ts';

const page = Schema.Struct({
  stopped: Schema.Boolean, candidates: Schema.Array(Schema.Number),
  triage: Schema.optional(Schema.Array(Schema.Number)),
  unverified: Schema.optional(Schema.Array(Schema.Number)),
  unavailable: Schema.optional(Schema.Boolean),
  skipped: Schema.optional(Schema.Array(Schema.Struct({ issue: Schema.Number, reason: Schema.String }))),
  slots: Schema.NullOr(Schema.Number), cursor: Schema.NullOr(Schema.String),
});
type Lane = typeof runtime.Type & { run: string; project: string; waitMs: number; coordinator: T3Thread; supervisor: T3Thread; repository: string; role: string; delivery?: { role: string; thread: T3Thread; stage?: string; projectMerge?: boolean } };
const savedTask = Schema.Struct({ assignment: scope, released: Schema.optional(Schema.Boolean), ...resumedCandidate.fields });
type Resume = typeof resumedCandidate.Type;

export function queuePasses(lane: Lane) {
  // One producer serializes selections. Admitted children own their slot until release.
  return Effect.awaitAllChildren(Effect.gen(function* () {
    let cursor: string | null = null;
    let lastDiagnostic = '';
    let outcome: T3Exit<string | null> | undefined;
    const startTask = (round: string, assignment: typeof scope.Type, resume?: Resume, released?: boolean) => Effect.forkChild(Effect.gen(function* () {
      const work = Effect.gen(() => runQueuedTask(lane, round, assignment, resume, released));
      const exit = yield* Effect.exit(work);
      if (exit._tag === 'Failure' || exit.value) outcome = exit;
    }), { startImmediately: true });
    const restored = yield* restoreQueueTasks(lane, startTask);
    if (restored) return restored;
    for (let pass = 1; ; pass++) {
      const round = `queue-${pass}`;
      const observed: typeof page.Type = yield* observeQueue(lane, round, cursor);
      if (outcome) return yield* outcome;
      if (observed.stopped) return 'STOP is active';
      const diagnostic = readyDiagnostic(observed);
      if (diagnostic && lastDiagnostic !== diagnostic) yield* notifyReadyDiagnostic(lane, round, diagnostic);
      lastDiagnostic = diagnostic;
      if (observed.triage?.length) yield* routeIntake(lane, round, observed.triage);
      if (observed.slots && observed.candidates.length) {
        const selection = yield* selectQueue(lane, round, observed.candidates, observed.slots);
        for (const issue of observed.candidates.filter(candidate => selection?.value.issues.includes(candidate))) {
          const { assignment } = yield* admitIssue(lane, round, issue, observed, selection!.thread);
          if (!assignment) continue;
          yield* startTask(`${round}-${issue}`, assignment);
        }
      }
      cursor = observed.cursor;
      if (cursor === null) yield* T3.wait(`${round}-wait`, { returns: Schema.String, timeout: `${lane.waitMs} millis` });
    }
  }));
}

function* restoreQueueTasks(lane: Lane,
  startTask: (round: string, assignment: typeof scope.Type, resume: Resume, released?: boolean) => T3Effect<unknown>) {
  const saved = yield* T3.step('restore-queue-candidates', { returns: Schema.Array(savedTask) }, Effect.tryPromise(async () => {
    const operations = await taskOperations(lane.runtimeRoot);
    const candidates = await operations.resumeQueueCandidates(lane.configPath, lane.run, lane.coordinator);
    return candidates.map(item => ({ released: undefined, reconciliation: undefined, recoveryHead: undefined, replacementHead: undefined, ...item, progress: item.progress && { ...item.progress, stage: item.progress.stage, terminal: item.progress.terminal && { ...item.progress.terminal, receipt: item.progress.terminal.receipt } } }));
  }));
  for (const { assignment, released, ...resume } of saved) {
    const round = `resume-${assignment.issue}`;
    if (resume.progress?.terminal) {
      yield* startTask(round, assignment, resume, released);
      continue;
    }
    const restored = yield* runQueuedTask(lane, round, assignment, resume, released);
    if (restored) return restored;
  }
  return null;
}

function routeIntake(lane: Lane, round: string, issues: readonly number[]) {
  return roleAgent(`${round}-intake-triage`, {
    thread: lane.supervisor,
    brief: `READY issues in ${lane.repository} awaiting intake approval: ${JSON.stringify(issues)}. They have not been assigned. Flag any approval that needs a maintainer decision and continue your current supervisor work.`,
    returns: Schema.Struct({ report: Schema.String }),
  });
}

function readyDiagnostic(observed: typeof page.Type) {
  if (observed.unavailable) return 'Could not read the GitHub READY queue. The workflow will retry.';
  return [
    ...(observed.skipped ?? []).map(({ issue, reason }) => `#${issue} skipped: ${reason}`),
    ...(observed.unverified ?? []).map(issue => `#${issue}: READY label history unavailable. Workflow will retry. Inspect with i247 task-status --issue ${issue} --format json.`),
  ].join('\n');
}

function notifyReadyDiagnostic(lane: Lane, round: string, diagnostic: string) {
  return roleAgent(`${round}-ready-observation`, {
    thread: lane.supervisor,
    brief: diagnostic,
    returns: Schema.Struct({ report: Schema.String }),
  });
}

function observeQueue(lane: Lane, round: string, cursor: string | null) {
  return T3.step(round, { returns: page }, Effect.tryPromise(async signal => {
    try {
      const operations = await taskOperations(lane.runtimeRoot);
      const observed = await operations.observeManagementQueue(lane.configPath, lane.run, cursor, signal);
      return { ...observed, unverified: observed.unverified, skipped: observed.skipped, unavailable: undefined };
    } catch {
      signal.throwIfAborted();
      return { stopped: false, candidates: [], slots: null, cursor: null, triage: undefined, unverified: undefined, skipped: undefined, unavailable: true };
    }
  }));
}

function* selectQueue(lane: Lane, round: string, candidates: readonly number[], slots: number) {
  const choice = yield* roleAgent(`${round}-select`, {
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

function* runQueuedTask(lane: Lane, round: string, assignment: typeof scope.Type, resume?: Resume, released?: boolean) {
  if (resume?.progress?.delivery && resume.candidate) {
    return yield* finishDelivery(lane, round, assignment, { ...resume.candidate, ci: resume.progress }, resume.progress, released);
  }
  const { configPath, runtimeRoot, launcherPath } = lane;
  const finished = yield* T3.invoke(`run-queued-task-${assignment.issue}`, task, { configPath, runtimeRoot, launcherPath, assignment, recheck: undefined, resume }, { key: assignment.run });
  if (finished.outcome === 'completed') return yield* finishDelivery(lane, round, { ...assignment, requirements: finished.value.requirements ?? assignment.requirements }, finished.value);
  if (finished.reason === savedForRestart) return 'STOP is active';
  return yield* blockQueueTask(lane, round, assignment, finished.reason);
}

function* finishDelivery(lane: Lane, round: string, assignment: typeof scope.Type, candidate: Accepted, saved?: CandidateProgress, released?: boolean) {
  if (saved?.terminal) return yield* completeDelivery(lane, round, assignment, { ...saved, terminal: saved.terminal }, released);
  const outcome = yield* deliverAcceptedCandidate(lane, round, assignment, candidate);
  if (outcome.status === 'stopped') return 'STOP is active';
  if (outcome.status === 'blocked') return yield* blockQueueTask(lane, round, assignment, outcome.reason);
  const progress = terminalDeliveryProgress(assignment.issue, outcome.candidate, lane.delivery?.stage, {
    status: outcome.status, reason: outcome.reason,
  });
  return yield* completeDelivery(lane, round, assignment, progress);
}

function* completeDelivery(lane: Lane, round: string, assignment: typeof scope.Type, progress: ReturnType<typeof terminalDeliveryProgress>, released?: boolean) {
  const { reason } = progress.terminal;
  const escalate = reason && !released ? () => blockQueueTask(lane, round, assignment, reason) : undefined;
  if (yield* notifyTerminalDelivery(lane, round, assignment, progress, escalate)) return 'STOP is active';
  if (reason) return null;
  return yield* releaseSlot(lane, round, assignment, true);
}

function* releaseSlot(lane: Lane, round: string, assignment: typeof scope.Type, delivered: boolean) {
  yield* T3.step(`${round}-release`, { returns: Schema.Boolean }, Effect.tryPromise(async () =>
    (await taskOperations(lane.runtimeRoot)).releaseManagementQueueSlot(lane.configPath, assignment, delivered)));
  return null;
}

function* blockQueueTask(lane: Lane, round: string, assignment: typeof scope.Type, reason: string) {
  const stopped = yield* T3.step(`${round}-report-blocker`, { returns: Schema.Boolean }, Effect.tryPromise(async signal => {
    const operations = await taskOperations(lane.runtimeRoot);
    const retain = () => operations.retainInterruptedQueueTask(lane.configPath, assignment);
    if (await retain()) return true;
    try {
      await (await observationOperations(lane.runtimeRoot)).recordManagementTaskOutcome(lane.configPath, assignment, { reason });
      await operations.releaseManagementQueueSlot(lane.configPath, assignment, false);
      return false;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.message === 'STOP is active for this installation.' && await retain()) return true;
      throw error;
    }
  }));
  return stopped ? 'STOP is active' : null;
}

async function saveDeliveryOnStop(lane: Lane, assignment: typeof scope.Type, accepted: { base: string; tested: string }) {
  const operations = await taskOperations(lane.runtimeRoot);
  return operations.saveQueueCandidateOnStop(lane.configPath, assignment, { ...accepted, runId: null, delivery: true, stage: lane.delivery?.stage });
}

type Accepted = Pick<typeof candidateReceipt.Type, 'repository' | 'pr' | 'head'> & { ci: { base: string | null; tested: string | null } };
const deliveryResult = Schema.Struct({
  status: Schema.Union([Schema.Literal('delivered'), Schema.Literal('refused'), Schema.Literal('stale'), Schema.Literal('blocked'), Schema.Literal('stopped'), Schema.Literal('correction')]),
  reason: Schema.NullOr(Schema.String),
});

const deliveryAttempts = 5;
const deliveryRetryCeilingMs = 60_000;

function* deliverAcceptedCandidate(lane: Lane, round: string, assignment: typeof scope.Type, initial: Accepted) {
  let accepted = initial;
  let reason = 'The live CI revision kept changing.';
  for (let attempt = 1; attempt <= deliveryAttempts; attempt++) {
    const step = `${round}-deliver-${attempt}`;
    const { base, tested } = accepted.ci;
    if (!base || !tested) return { status: 'blocked' as const, reason: 'Accepted candidate has no exact CI revision', candidate: accepted };
    const approval = { base, tested };
    const outcome = yield* attemptDelivery(step, lane, { assignment, candidate: accepted, approval });
    if (concludesDelivery(outcome.status)) return { status: outcome.status, reason: outcome.reason, candidate: accepted };
    if (outcome.reason) reason = outcome.reason;
    if ((outcome.status === 'stale' || outcome.status === 'correction') && attempt < deliveryAttempts) {
      const refreshed: { outcome: 'completed'; value: Accepted } | { outcome: 'stopped' | 'skipped' | 'cancelled'; reason: string }
        = yield* invokeRecheck(lane, assignment, accepted, attempt, outcome.status === 'correction' ? reason : undefined);
      if (refreshed.outcome !== 'completed') {
        if (refreshed.reason === savedForRestart || (yield* T3.step(`${step}-recheck-stop`, { returns: Schema.Boolean },
          Effect.tryPromise(() => saveDeliveryOnStop(lane, assignment, approval))))) return { status: 'stopped' as const, reason: null, candidate: accepted };
        return { status: 'blocked' as const, reason: refreshed.reason, candidate: accepted };
      }
      accepted = refreshed.value;
    } else if (attempt < deliveryAttempts) {
      const waitMs = Math.min(deliveryRetryCeilingMs, lane.waitMs * 2 ** (attempt - 1));
      yield* T3.wait(`${step}-retry`, { returns: Schema.String, timeout: `${waitMs} millis` });
    }
  }
  return { status: 'exhausted' as const, reason: `Delivery retry budget exhausted. ${reason}`, candidate: accepted };
}

function concludesDelivery(status: typeof deliveryResult.Type.status) {
  return status === 'stopped' || status === 'delivered' || status === 'refused';
}

function* attemptDelivery(step: string, lane: Lane, selected: Selected) {
  const staged = yield* stageDelivery(step, lane, selected);
  if (staged.stopped) return { status: 'stopped' as const, reason: null };
  if (staged.reason) return { status: 'blocked' as const, reason: staged.reason };
  if (lane.delivery?.projectMerge) yield* requestProjectMerge(step, lane, selected, lane.delivery.thread);
  if (staged.batch) yield* T3.wait(`${step}-collect`, { returns: Schema.String, timeout: '5 seconds' });
  return yield* deliver(step, lane, selected, staged.batch);
}

function* requestProjectMerge(step: string, lane: Lane, selected: Selected, thread: T3Thread) {
  const admission = yield* T3.step(`${step}-project-merge-admission-v2`, {
    returns: Schema.Union([Schema.Literal('merge-required'), Schema.Literal('already-merged'), Schema.Literal('recheck-delivery')]),
  }, Effect.tryPromise(async signal => {
    const source = new URL('../delivery/workflow-delivery.js', lane.runtimeRoot);
    const { prepareProjectWorkflowMerge } = await import(source.href) as typeof import('../../../src/delivery/workflow-delivery.js');
    try {
      return await prepareProjectWorkflowMerge(lane.configPath, deliveryActor(lane), selected, signal);
    } catch {
      signal.throwIfAborted();
      // The delivery operation re-reads the authoritative PR and classifies the refusal or stale base.
      return 'recheck-delivery' as const;
    }
  }));
  if (admission !== 'merge-required') return;
  const { pr, head, repository } = selected.candidate;
  yield* roleAgent(`${step}-project-merge`, {
    thread,
    brief: `Follow your project merge instructions for https://github.com/${repository}/pull/${pr} at the exact head ${head}. The management workflow admitted this exact candidate using its recorded assignment, CI and required decisions. Use i247 pr-status for the current workflow evidence and recheck the exact head before applying the project procedure. Keep all project merge checks in force, and leave delivery recording to this workflow. If main or the candidate changes, return the concrete blocker. Do not merge a different head.`,
    returns: Schema.Struct({ report: Schema.String }),
  });
}

function invokeRecheck(lane: Lane, assignment: typeof scope.Type, candidate: Accepted, ordinal: number, correction?: string) {
  const { configPath, runtimeRoot, launcherPath, project } = lane;
  return T3.invoke(`run-queued-recheck-${assignment.issue}-${ordinal}`, task, {
    configPath, runtimeRoot, launcherPath, assignment, recheck: { candidate, project, ordinal, declarative: lane.delivery ? true : undefined, correction }, resume: undefined,
  }, { key: `${assignment.run}/recheck-${ordinal}` });
}

type Selected = { assignment: typeof scope.Type; candidate: typeof candidateReceipt.Type; approval: { base: string; tested: string } };

type BatchOperations = typeof import('../../../src/delivery/workflow-batch.js');

async function executeBatchStep<Method extends keyof BatchOperations>(method: Method, lane: Lane, selected: Selected, signal: AbortSignal) {
  const source = new URL('../runtime/workflow-check-process.js', lane.runtimeRoot);
  const { runWorkflowCheck } = await import(source.href) as typeof import('../../../src/runtime/workflow-check-process.js');
  const batch = new URL('../delivery/workflow-batch.js', lane.runtimeRoot);
  return runWorkflowCheck<Awaited<ReturnType<BatchOperations[Method]>>>(batch, method,
    [lane.configPath, deliveryActor(lane), selected], signal);
}

const stagingResult = Schema.Struct({ stopped: Schema.Boolean, batch: Schema.Boolean, reason: Schema.NullOr(Schema.String) });

function stageDelivery(step: string, lane: Lane, selected: Selected) {
  return T3.step(`${step}-stage`, { returns: stagingResult }, Effect.tryPromise(async signal => {
    const stopped = { stopped: true, batch: false, reason: null };
    if (await saveDeliveryOnStop(lane, selected.assignment, selected.approval)) return stopped;
    try {
      const batch = await executeBatchStep('stageAcceptedWorkflowDelivery', lane, selected, signal);
      return { stopped: false, batch, reason: null };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.message === 'STOP is active for this installation.'
        && await saveDeliveryOnStop(lane, selected.assignment, selected.approval)) return stopped;
      return { stopped: false, batch: false, reason: error instanceof Error ? error.message : 'Delivery staging failed' };
    }
  }));
}

function deliver(step: string, lane: Lane, selected: Selected, staged: boolean) {
  return T3.step(step, { returns: deliveryResult }, Effect.tryPromise(async signal => {
    const stopped = { status: 'stopped', reason: null } as const;
    if (await saveDeliveryOnStop(lane, selected.assignment, selected.approval)) return stopped;
    try {
      const actor = deliveryActor(lane);
      if (staged) return await executeBatchStep('deliverAcceptedWorkflowBatch', lane, selected, signal);
      const source = new URL('../delivery/workflow-delivery.js', lane.runtimeRoot);
      const { attemptAcceptedWorkflowDelivery } = await import(source.href) as typeof import('../../../src/delivery/workflow-delivery.js');
      return await attemptAcceptedWorkflowDelivery(lane.configPath, actor, selected, selected.approval, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof Error && error.message === 'STOP is active for this installation.' && await saveDeliveryOnStop(lane, selected.assignment, selected.approval)) return stopped;
      return { status: 'blocked' as const, reason: error instanceof Error ? error.message : 'Guarded delivery failed' };
    }
  }));
}

function deliveryActor(lane: Lane) {
  return lane.delivery
    ? { role: lane.delivery.role, sessionId: lane.delivery.thread.threadId }
    : { role: lane.role, sessionId: lane.coordinator.threadId };
}
