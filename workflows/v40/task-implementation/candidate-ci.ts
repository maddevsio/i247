import { runtime, scope } from '../shared.ts';
import { type CandidateProgress, candidateCheckpoint } from './checkpoint.ts';
import { candidateType } from './registration.ts';

type Input = typeof runtime.Type & {
  assignment: typeof scope.Type; resume?: { progress: CandidateProgress | null }; stage?: string;
};
type Candidate = typeof candidateType.Type;

export const ci = Schema.Struct({
  rework: Schema.NullOr(Schema.String), waitMs: Schema.Number, attempts: Schema.Number, wait: Schema.Boolean,
  runId: Schema.NullOr(Schema.Number), retryable: Schema.Boolean, waitMaxMs: Schema.Number, timeoutMs: Schema.Number,
  status: Schema.String, tested: Schema.NullOr(Schema.String), reason: Schema.String, run: Schema.NullOr(Schema.String), base: Schema.NullOr(Schema.String),
});

export function* recoverCandidateCi(input: Input, candidate: Candidate, worker: T3Thread, attempt: number, initial?: typeof ci.Type, revisit?: number) {
  const key = revisit === undefined ? `ci-${attempt}` : `ci-${attempt}-revisit-${revisit}`;
  return yield* recoverNamedCandidateCi(input, candidate, worker, key, initial);
}

export function* recoverNamedCandidateCi(input: Input, candidate: Candidate, worker: T3Thread, key: string, initial?: typeof ci.Type) {
  let state = yield* candidateCi(input, candidate, key, undefined, initial);
  if (state.reason === 'retained_ci_base_changed') {
    const decision = yield* chooseRecovery(worker, `${key}-choose-base-recovery`, `The base of ${candidateLink(candidate)} moved to ${state.base} while checking head ${candidate.head}. Inspect the current base and candidate.`);
    if (decision.outcome !== 'done' || decision.thread?.threadId !== worker.threadId || decision.thread.environment !== worker.environment) {
      return { ...state, reason: 'base_recovery_decision_unavailable' };
    }
    if (decision.value.action === 'fix') {
      return { ...state, rework: `Update the branch for the new main base ${state.base}.` };
    }
    if (decision.value.action === 'retry') {
      state = yield* candidateCi(input, candidate, `${key}-new-base`);
    }
  }
  if (state.retryable && state.runId !== null) state = yield* recoverStartup(input, candidate, worker, key, state);
  if (state.wait || state.status === 'unavailable' || state.reason === 'retained_ci_base_changed' || (input.stage && state.retryable)) {
    yield* notifyWorker(worker, candidate, `${key}-blocked`, state);
    return ciRecoveryDiagnostic(candidate, state);
  }
  return state;
}

function* recoverStartup(input: Input, candidate: Candidate, worker: T3Thread, key: string, state: typeof ci.Type) {
  if (input.stage) return yield* candidateCi(input, candidate, `${key}-retry`, state);
  const choice = yield* chooseRecovery(worker, `${key}-choose-startup-recovery`,
    `CI startup failed for ${candidateLink(candidate)} at ${candidate.head}. Run ${state.run}, tested SHA ${state.tested}, base SHA ${state.base}. Inspect the exact candidate and failure.`);
  if (choice.outcome !== 'done' || choice.thread?.threadId !== worker.threadId || choice.thread.environment !== worker.environment) {
    return { ...state, reason: 'startup_failure_recovery_decision_unavailable' };
  }
  if (choice.value?.action === 'fix') {
    return { ...state, rework: `Investigate the startup failure at ${state.run} and fix the branch for the current base ${state.base}.` };
  }
  if (choice.value?.action !== 'retry') {
    return { ...state, reason: 'startup_failure_recovery_decision_invalid' };
  }
  return yield* candidateCi(input, candidate, `${key}-retry`, state);
}

function candidateLink(candidate: Candidate) {
  return `https://github.com/${candidate.repository}/pull/${candidate.pr}`;
}

function chooseRecovery(worker: T3Thread, name: string, diagnostic: string) {
  return T3.agent.try(name, {
    thread: worker,
    brief: `${diagnostic} Return fix if the branch needs changes, or retry to check the same head. Leave edits and CI to the next workflow step.`,
    returns: Schema.Struct({ action: Schema.Union([Schema.Literal('fix'), Schema.Literal('retry')]) }),
  });
}

function notifyWorker(worker: T3Thread, candidate: Candidate, key: string, state: typeof ci.Type) {
  return T3.agent.try(`${key}-notify-implementer`, {
    thread: worker,
    brief: `CI recovery for ${candidateLink(candidate)} at ${candidate.head}. Run ${state.run ?? 'not observed'}, tested SHA ${state.tested ?? 'unknown'}, base SHA ${state.base ?? 'unknown'}. Diagnostic: ${state.reason}. Acknowledge the diagnostic as received. The workflow owns CI observation and any guarded retry. Leave the branch and PR as they are.`,
    returns: Schema.Struct({ received: Schema.Boolean }),
  });
}

export async function readCandidateCi(input: Input, candidate: Candidate, signal: AbortSignal, dispatch: boolean, options?: Parameters<typeof import('../../../src/ci/workflow-ci.js').checkWorkflowCi>[4]) {
  const module = await import(new URL('../ci/workflow-ci.js', input.runtimeRoot).href) as typeof import('../../../src/ci/workflow-ci.js');
  return module.checkWorkflowCi(input.configPath, input.assignment, candidate, dispatch, options, signal);
}

export function* candidateCi(input: Input, candidate: Candidate, key: string, retry?: typeof ci.Type, initial?: typeof ci.Type) {
  const afterRun = retry?.runId ?? undefined;
  let state = initial ?? (yield* initialCandidateCi(input, candidate, key, retry));
  let dispatchPending = !retry && state.status === 'unavailable';
  let remaining = state.timeoutMs;
  let interval = state.waitMs;
  let retained = retainRun(state);
  let retryPending = retry && state.status === 'unavailable' ? retry : undefined;
  for (let poll = 1; state.wait && remaining > 0; poll++) {
    const delay = Math.min(interval, remaining);
    yield* T3.wait(`${key}-wait-${poll}`, { returns: Schema.String, timeout: `${delay} millis` });
    remaining -= delay;
    interval = Math.min(interval * 2, state.waitMaxMs);
    state = yield* candidateCheckpoint(input, `${key}-poll-${poll}`, ci, signal => retryPending
      ? readCandidateCi(input, candidate, signal, false, { retryRun: afterRun, retained: retryPending })
      : readCandidateCi(input, candidate, signal, dispatchPending, { retained, afterRun }),
    { progress: { ...(retained ?? state), delivery: false } });
    if (state.status !== 'unavailable') {
      retryPending = undefined;
      dispatchPending = false;
    }
    retained = retainRun(state) ?? retained;
  }
  const lastRun = retained ?? retry;
  return state.wait && lastRun
    ? { ...state, run: lastRun.run, runId: lastRun.runId, tested: lastRun.tested, base: lastRun.base }
    : state;
}

function initialCandidateCi(input: Input, candidate: Candidate, key: string, retry?: typeof ci.Type) {
  const progress = key === 'ci-0' ? input.resume?.progress ?? undefined : undefined;
  return candidateCheckpoint(input, `${key}-initial`, ci, signal => {
    if (retry) return readCandidateCi(input, candidate, signal, false, { retryRun: retry.runId ?? undefined, retained: retry });
    if (progress?.runId) return readCandidateCi(input, candidate, signal, false, { retained: progress });
    return readCandidateCi(input, candidate, signal, true);
  }, { progress });
}

function retainRun(state: typeof ci.Type) {
  if (state.status === 'no-run' && state.tested && state.base) return state;
  return state.status === 'pending' && state.runId !== null ? state : undefined;
}

function ciRecoveryDiagnostic<State extends { wait: boolean; reason: string; runId: number | null }>(candidate: { pr: number; head: string }, state: State) {
  const diagnostic = state.wait ? `observation budget exhausted (${state.reason})` : state.reason;
  const run = state.runId ? ` --run ${state.runId}` : '';
  return { ...state, reason: `${diagnostic}. Observe PR #${candidate.pr} at ${candidate.head} using ci-status${run} before any dispatch` };
}
