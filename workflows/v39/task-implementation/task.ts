import { model, openRole, runtime, scope, taskOperations } from '../shared.ts';
import { candidateCheckpoint, candidateProgress, checkpoint, savedForRestart } from './checkpoint.ts';

const submission = Schema.Struct({ pr: Schema.Number, head: Schema.String });
const candidateType = Schema.Struct({ ...submission.fields, repository: Schema.String });
const registration = Schema.Union([
  Schema.Struct({ candidate: candidateType }),
  Schema.Struct({ refusal: Schema.String }),
]);
const workerType = Schema.Struct({ threadId: Schema.String, environment: Schema.String });
const setup = Schema.Struct({ role: Schema.String, project: Schema.String, repository: Schema.String, base: Schema.String, branch: Schema.String, reviewBeforeCi: Schema.Boolean, reworkLimit: Schema.Union([Schema.Number, Schema.Literal("infinite")]), model });
const verdictRoute = Schema.Struct({ role: Schema.String, positive: Schema.String, negative: Schema.String, model });
const publication = Schema.Struct({ publication: Schema.String, approved: Schema.Boolean });
const ci = Schema.Struct({
  rework: Schema.NullOr(Schema.String), waitMs: Schema.Number, attempts: Schema.Number, wait: Schema.Boolean,
  runId: Schema.NullOr(Schema.Number), retryable: Schema.Boolean, waitMaxMs: Schema.Number, timeoutMs: Schema.Number,
  status: Schema.String, tested: Schema.NullOr(Schema.String), reason: Schema.String, run: Schema.NullOr(Schema.String), base: Schema.NullOr(Schema.String),
});
const decisionValue = Schema.Struct({ notes: Schema.String, verdict: Schema.String, head: Schema.String, base: Schema.String, tested: Schema.String });
const recheckType = Schema.Struct({ candidate: candidateType, ordinal: Schema.Number, project: Schema.String });
export const resumedCandidate = Schema.Struct({ candidate: candidateType, worker: workerType, progress: Schema.NullOr(candidateProgress) });
type Input = typeof runtime.Type & { assignment: typeof scope.Type; recheck?: typeof recheckType.Type; resume?: typeof resumedCandidate.Type };
type Candidate = typeof candidateType.Type;

function workerOps(input: Input) {
  return import(new URL('../task/workflow-implementation.js', input.runtimeRoot).href) as Promise<typeof import('../../../src/task/workflow-implementation.js')>;
}

function decisions(input: Input) {
  return import(new URL('../publication/workflow-decisions.js', input.runtimeRoot).href) as Promise<typeof import('../../../src/publication/workflow-decisions.js')>;
}

export const task = T3.workflow('i247-task-implementation', {
  version: 39, payload: Schema.Struct({ ...runtime.fields, assignment: scope, recheck: Schema.optional(recheckType), resume: Schema.optional(resumedCandidate) }),
}, Effect.fn(function* (input: Input) {
  if (input.recheck) return yield* recheckCandidate(input, input.recheck);
  return yield* implement(input);
}));

function* implement(input: Input) {
  const { configPath, assignment, launcherPath } = input;
  const confirmed = yield* checkpoint('confirm-approved-assignment', scope,
    async () => (await taskOperations(input.runtimeRoot)).assignWorkflowTask(configPath, assignment.issue));
  if (confirmed.run !== assignment.run || confirmed.requirements !== assignment.requirements) return yield* T3.stop('Assignment or approved requirements changed');
  const route = yield* checkpoint('implementer-route', setup,
    async () => (await workerOps(input)).implementationRoute(configPath, assignment.issue));
  const { worker, bound } = yield* implementationWorker(input, route);

  const seenHeads = new Set<string>();
  let previous: Candidate | undefined;
  let rework = '';
  const { reworkLimit } = route;
  for (let attempt = 0; reworkLimit === "infinite" || attempt <= reworkLimit; attempt++) {
    const prior = previous;
    if (prior) yield* candidateCheckpoint(input, `authorize-rework-${attempt}`, Schema.Boolean,
      async () => (await workerOps(input)).prepareImplementationRework(configPath, assignment, bound, prior));
    const result = yield* implementationAttempt(input, worker, { prior, rework, attempt, seenHeads, route });
    if ('refusal' in result) {
      rework = result.refusal;
      continue;
    }
    const { candidate } = result;
    seenHeads.add(candidate.head);
    if (assignment.run.endsWith(`/issue-${assignment.issue}`) && (yield* pauseCandidate(input, attempt))) {
      return yield* T3.stop(savedForRestart);
    }
    const outcome = yield* evaluateCandidate(input, route, candidate, worker, attempt);
    if ('status' in outcome) return outcome;
    rework = outcome.rework;
    if ('acceptanceRefused' in outcome && attempt === reworkLimit) return yield* T3.stop(rework);
    if (input.resume && attempt === 0) {
      yield* openRole('open-implementer', configPath, launcherPath, route.role, assignment.issue, { thread: worker });
    }
    previous = candidate;
  }
  return yield* T3.stop(`Rework limit reached. ${rework}`);
}

function* implementationWorker(input: Input, route: typeof setup.Type) {
  if (input.resume) return { worker: input.resume.worker, bound: input.resume.worker };
  const { assignment, configPath, launcherPath } = input;
  const worker = yield* openRole('open-implementer', configPath, launcherPath, route.role, assignment.issue,
    worktreeTarget(route.project, route.model, `i247 implementer #${assignment.issue}`, `origin/${route.base}`, route.branch, true));
  const bound = yield* checkpoint('bind-implementer', workerType,
    async () => (await workerOps(input)).bindImplementation(configPath, assignment, worker));
  return { worker, bound };
}

function pauseCandidate(input: Input, attempt: number) {
  return checkpoint(`candidate-stop-${attempt}`, Schema.Boolean, async () => {
    const operations = await taskOperations(input.runtimeRoot);
    return operations.saveQueueCandidateOnStop(input.configPath, input.assignment, attempt === 0 ? input.resume?.progress ?? undefined : undefined);
  });
}

function* implementationAttempt(input: Input, worker: T3Thread, request: Parameters<typeof requestImplementation>[2]) {
  if (input.resume && request.attempt === 0) return { candidate: input.resume.candidate };
  return yield* requestImplementation(input, worker, request);
}

function* requestImplementation(input: Input, worker: T3Thread, { prior, rework, attempt, seenHeads, route }: {
  prior: Candidate | undefined; rework: string; attempt: number; seenHeads: ReadonlySet<string>; route: typeof setup.Type;
}) {
    const { configPath, assignment } = input;
    const step = attempt ? `rework-implementation-${attempt}` : 'implement-approved-issue';
    const work = yield* T3.agent(step, {
      thread: worker,
      brief: prior
        ? `Revise PR https://github.com/${prior.repository}/pull/${prior.pr} at ${prior.head}. ${rework} Stay within approved issue #${assignment.issue}. Run make quick and push a new commit to the same branch and PR. Return its number and full head SHA as pr and head. Leave CI, decisions and delivery to the workflow.`
        : `Implement only the approved scope at https://github.com/${route.repository}/issues/${assignment.issue}. ${rework ? `Previous submission refused: ${rework} ` : ''}Run make quick, push ${route.branch} and open one ready PR into ${route.base} with a separate Closes #${assignment.issue} line. Return pr and full head SHA. Leave CI, decisions and delivery to the workflow.`,
      returns: submission,
    });
    return yield* checkpoint(`record-candidate-${attempt}`, registration, async () => {
      const { pr, head } = work.value;
      if (!Number.isSafeInteger(pr) || pr <= 0) return { refusal: `Expected a positive PR number, received ${pr}.` };
      if (!/^[a-f0-9]{40}$/.test(head)) return { refusal: 'Expected a full 40-character GitHub head SHA.' };
      if (seenHeads.has(head)) return { refusal: 'The implementer returned an already evaluated head.' };
      const candidate = await (await workerOps(input)).submitImplementation(configPath, assignment, work.thread, work.value, prior && { attempt, previous: prior }, step);
      return { candidate };
    });
}

function* evaluateCandidate(input: Input, route: typeof setup.Type, candidate: Candidate, worker: T3Thread, attempt: number) {
  const { project } = route;
  const early = reviewBeforeObservation(input, route) ? yield* startCandidateReview(input, project, candidate, attempt) : undefined;
  if (early?.review && !early.review.approved) return reviewRework(early.review);
  const checked = yield* recoverCandidateCi(input, candidate, worker, attempt, early?.initial);
  if (checked.status !== 'success') return yield* ciRework(checked);
  if (early?.review && (early.initial.base !== checked.base || early.initial.tested !== checked.tested)) {
    return yield* T3.stop('The exact CI revision changed during review. Recheck the current candidate.');
  }
  const review = early?.review ?? (yield* decide(input, project, candidate, checked, 'review', attempt));
  if (!review.approved) return reviewRework(review);
  const acceptance = yield* decide(input, project, candidate, checked, 'acceptance', attempt);
  if (!acceptance.approved) return { rework: `Acceptance refused: ${acceptance.publication}`, acceptanceRefused: true };
  return yield* acceptedResult(input, candidate, checked, review.publication, acceptance.publication, attempt);
}

function reviewBeforeObservation(input: Input, route: typeof setup.Type) {
  return route.reviewBeforeCi && !input.resume?.progress;
}

function* ciRework(checked: typeof ci.Type) {
  if (!checked.rework) return yield* T3.stop(`Candidate CI ${checked.status}: ${checked.reason}${checked.run ? ` (${checked.run})` : ''}`);
  return { rework: `CI rework: ${checked.rework}` };
}

function reviewRework(review: typeof publication.Type) {
  return { rework: `Review requested changes: ${review.publication}` };
}

function* recheckCandidate(input: Input, recheck: typeof recheckType.Type) {
  const { candidate, project, ordinal } = recheck;
  let checked = yield* candidateCi(input, candidate, 'ci-recheck');
  if (checked.reason === 'retained_ci_base_changed') {
    checked = yield* candidateCi(input, candidate, 'ci-recheck-new-base');
  }
  if (checked.status !== 'success') return yield* T3.stop(`Candidate recheck CI ${checked.status}: ${checked.reason}`);
  const review = yield* decide(input, project, candidate, checked, 'review', 0, ordinal);
  if (!review.approved) return yield* T3.stop(`Candidate recheck review refused: ${review.publication}`);
  const acceptance = yield* decide(input, project, candidate, checked, 'acceptance', 0, ordinal);
  if (!acceptance.approved) return yield* T3.stop(`Candidate recheck acceptance refused: ${acceptance.publication}`);
  return { status: 'accepted', ...candidate, ci: checked, review: review.publication, acceptance: acceptance.publication };
}

function* acceptedResult(input: Input, candidate: Candidate, checked: typeof ci.Type, review: string, acceptance: string, attempt: number) {
  const { configPath, assignment } = input;
  // Queue delivery checks the live revision and both publications before any merge.
  if (assignment.run.endsWith(`/issue-${assignment.issue}`)) return { status: 'accepted', ...candidate, ci: checked, review, acceptance };
  const admission = yield* checkpoint(`delivery-admission-${attempt}`, Schema.Struct({ review: Schema.String, acceptance: Schema.String, ci }),
    async signal => (await decisions(input)).checkWorkflowDeliveryAdmission(configPath, assignment, candidate, signal));
  return { status: 'accepted', ...candidate, ...admission };
}

function* startCandidateReview(input: Input, project: string, candidate: Candidate, attempt: number) {
  const initial = yield* candidateCheckpoint(input, `ci-${attempt}-initial`, ci, signal => readCandidateCi(input, candidate, signal, true));
  if (!initial.base || !initial.tested || !['pending', 'no-run'].includes(initial.status)) return { initial };
  const review = yield* decide(input, project, candidate, initial, 'review', attempt);
  return { initial, review };
}

function* recoverCandidateCi(input: Input, candidate: Candidate, worker: T3Thread, attempt: number, initial?: typeof ci.Type) {
  const key = `ci-${attempt}`;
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
  if (state.wait || state.status === 'unavailable' || state.reason === 'retained_ci_base_changed') {
    yield* notifyWorker(worker, candidate, `${key}-blocked`, state);
    const diagnostic = state.wait ? `observation budget exhausted (${state.reason})` : state.reason;
    return { ...state, reason: `${diagnostic}. Observe PR #${candidate.pr} at ${candidate.head} using ci-status${state.runId ? ` --run ${state.runId}` : ''} before any dispatch` };
  }
  return state;
}

function* recoverStartup(input: Input, candidate: Candidate, worker: T3Thread, key: string, state: typeof ci.Type) {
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

async function readCandidateCi(input: Input, candidate: Candidate, signal: AbortSignal, dispatch: boolean, options?: Parameters<typeof import('../../../src/ci/workflow-ci.js').checkWorkflowCi>[4]) {
  const module = await import(new URL('../ci/workflow-ci.js', input.runtimeRoot).href) as typeof import('../../../src/ci/workflow-ci.js');
  return module.checkWorkflowCi(input.configPath, input.assignment, candidate, dispatch, options, signal);
}

function* candidateCi(input: Input, candidate: Candidate, key: string, retry?: typeof ci.Type, initial?: typeof ci.Type) {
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

function* decide(input: Input, project: string, candidate: Candidate, checked: typeof ci.Type, purpose: 'review' | 'acceptance', attempt: number, recheck?: number) {
  const original = attempt ? `${purpose}-${attempt}` : purpose;
  const key = recheck ? `${purpose}-recheck-${recheck}` : original;
  const { configPath, launcherPath, assignment } = input;
  const progress = { ...checked, delivery: false };
  const restored = yield* restoreDecision(input, candidate, checked, purpose, key);
  if (restored) return restored;
  const role = yield* candidateCheckpoint(input, `route-${key}`, verdictRoute, async () => (await decisions(input)).decisionRoute(configPath, purpose), { progress });
  const target = worktreeTarget(project, role.model, `i247 ${key} #${assignment.issue}`, candidate.head, `i247/issue-${assignment.issue}-${key}`, false);
  const thread = yield* openRole(`briefing-${key}`, configPath, launcherPath, role.role, assignment.issue, target);
  if (assignment.run.endsWith(`/issue-${assignment.issue}`)) {
    yield* candidateCheckpoint(input, `before-decision-${key}`, Schema.Boolean, async () => true, { progress });
  }
  const result = yield* T3.agent(`decision-${key}`, {
    thread,
    brief: [
      `Check https://github.com/${candidate.repository}/pull/${candidate.pr} against approved issue #${assignment.issue}. Inspect head ${candidate.head} against base ${checked.base}. ${checked.status === "success" ? `Exact CI tested ${checked.tested} at ${checked.run}.` : `Exact CI is pending for ${checked.tested}.`}`,
      purpose === 'review' ? 'Independently verify technical correctness.' : 'Independently verify product acceptance criteria. Include a nonempty ## Checked section in the notes.',
      `Return head, base, tested, notes and verdict ${role.positive} or ${role.negative}. Leave publication and edits to the workflow.`,
    ].join('\n'),
    returns: decisionValue,
  });
  return yield* candidateCheckpoint(input, `record-${key}`, publication,
    async signal => (await decisions(input)).publishWorkflowDecision(configPath, assignment, candidate, purpose, result.thread, attempt, recheck, signal),
    { progress, finish: true });
}

function* restoreDecision(input: Input, candidate: Candidate, checked: typeof ci.Type, purpose: 'review' | 'acceptance', key: string) {
  if (!input.resume || !checked.base || !checked.tested) return null;
  const revision = { base: checked.base, tested: checked.tested };
  return yield* candidateCheckpoint(input, `restore-${key}`, Schema.NullOr(publication), async signal =>
    (await decisions(input)).restoreWorkflowDecision(input.configPath, input.assignment, candidate, purpose, revision, signal),
  { progress: { ...checked, delivery: false } });
}

function worktreeTarget(project: string, selectedModel: typeof model.Type, title: string, baseRef: string, branch: string, startFromOrigin: boolean): T3AgentTarget {
  return { project, model: selectedModel, title, workspace: { type: 'worktree', baseRef, branch, startFromOrigin } };
}
