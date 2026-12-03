import { createHash } from 'node:crypto';
import { candidateCi, ci, readCandidateCi, recoverCandidateCi, recoverNamedCandidateCi } from './candidate-ci.ts';
import { evaluateConfiguredCandidate, taskRoute } from './candidate-route.ts';
import { model, openRole, runtime, scope, taskOperations, worktreeTarget } from '../shared.ts';
import { confirmReconciliationMayStart, reconciliationBrief, restoreReconciliation, stopReconciliation } from './reconcile.ts';
import { candidateType, implementationAttempt, replacementCorrection, workerOps } from './registration.ts';
import { candidateCheckpoint, candidateProgress, checkpoint, savedForRestart } from './checkpoint.ts';

const workerType = Schema.Struct({ threadId: Schema.String, environment: Schema.String });
const setup = Schema.Struct({ role: Schema.String, project: Schema.String, repository: Schema.String, base: Schema.String, branch: Schema.String, localCheck: Schema.Union([Schema.Literal('quick'), Schema.Literal('check')]), reviewBeforeCi: Schema.Boolean, taskRoute: Schema.optional(taskRoute), reworkLimit: Schema.Union([Schema.Number, Schema.Literal("infinite")]), model });
const verdictRoute = Schema.Struct({ role: Schema.String, positive: Schema.String, negative: Schema.String, model });
const publication = Schema.Struct({ publication: Schema.String, approved: Schema.Boolean });
const recheckType = Schema.Struct({ candidate: candidateType, ordinal: Schema.Number, project: Schema.String, declarative: Schema.optional(Schema.Boolean), correction: Schema.optional(Schema.String) });
const maximumDeliveryCorrections = 5;
export const resumedCandidate = Schema.Struct({ candidate: Schema.NullOr(candidateType), worker: workerType, progress: Schema.NullOr(candidateProgress), recoveryHead: Schema.optional(Schema.String), replacementHead: Schema.optional(Schema.String), reconciliation: Schema.optional(Schema.Struct({ retiredHead: Schema.String })) });
type Input = typeof runtime.Type & { assignment: typeof scope.Type; recheck?: typeof recheckType.Type; resume?: typeof resumedCandidate.Type; stage?: string };
type Candidate = typeof candidateType.Type;

function decisions(input: Input) {
  return import(new URL('../publication/workflow-decisions.js', input.runtimeRoot).href) as Promise<typeof import('../../../src/publication/workflow-decisions.js')>;
}

export const task = T3.workflow('i247-task-implementation', {
  version: 50, payload: Schema.Struct({ ...runtime.fields, assignment: scope, recheck: Schema.optional(recheckType), resume: Schema.optional(resumedCandidate) }),
}, Effect.fn(function* (input: Input) {
  if (input.recheck) return yield* recheckCandidate(input, input.recheck);
  return yield* implement(input);
}));

function* implement(input: Input) {
  const { configPath, assignment } = input;
  if (input.resume?.reconciliation) {
    input = { ...input, assignment: yield* restoreReconciliation(input) };
  } else {
    const confirmed = yield* checkpoint('confirm-approved-assignment', scope,
      async () => (await taskOperations(input.runtimeRoot)).assignWorkflowTask(configPath, assignment.issue));
    if (confirmed.run !== assignment.run || confirmed.requirements !== assignment.requirements) return yield* T3.stop('Assignment or approved requirements changed');
  }
  const route = yield* checkpoint('implementer-route', setup,
    async () => (await workerOps(input)).implementationRoute(configPath, assignment.issue));
  const { worker, bound } = yield* implementationWorker(input, route);
  return yield* implementationPasses(input, route, worker, bound, replacementCorrection(input));
}

function implementationState(input: Input, bound: T3Thread, role: string, correction?: { candidate: Candidate; rework: string }) {
  if (correction) return { reconciling: undefined, previous: correction.candidate, rework: correction.rework, seenHeads: new Set([correction.candidate.head]) };
  const reconciling = input.resume?.reconciliation;
  const previous = reconciling ? input.resume?.candidate ?? undefined : undefined;
  return {
    reconciling, previous,
    rework: reconciling ? reconciliationBrief(input, bound, role) : '',
    seenHeads: new Set(reconciling ? [reconciling.retiredHead] : []),
  };
}

function* implementationPasses(initial: Input, route: typeof setup.Type, worker: T3Thread, bound: T3Thread, correction?: { candidate: Candidate; rework: string }) {
  let input = initial;
  const { configPath, assignment } = initial;
  const state = implementationState(input, bound, route.role, correction);
  const { seenHeads } = state;
  let { reconciling, previous, rework } = state;
  const { reworkLimit } = route;
  for (let attempt = correction ? 1 : 0; reworkLimit === "infinite" || attempt <= reworkLimit; attempt++) {
    const prior = previous;
    if (prior && !reconciling) yield* candidateCheckpoint(input, `authorize-rework-${attempt}`, Schema.Boolean,
      async () => (await workerOps(input)).prepareImplementationRework(configPath, input.assignment, bound, prior));
    yield* confirmReconciliationMayStart(input, attempt, reconciling);
    const result = yield* implementationAttempt(input, worker, { prior, rework, attempt, seenHeads, route });
    if ('stopped' in result) return yield* stopReconciliation(input, result.retiredHead);
    if ('reconcile' in result) {
      reconciling = { retiredHead: result.retiredHead };
      seenHeads.add(result.retiredHead);
      input = { ...input, assignment: { ...input.assignment, requirements: result.reconcile } };
      rework = reconciliationBrief(input, bound, route.role);
      continue;
    }
    if ('refusal' in result) {
      rework = result.refusal;
      continue;
    }
    reconciling = undefined;
    const { candidate } = result;
    seenHeads.add(candidate.head);
    if (yield* pauseQueueCandidate(input, attempt)) {
      return yield* T3.stop(savedForRestart);
    }
    const outcome = yield* runCandidateRoute(input, route, candidate, worker, attempt);
    if ('status' in outcome) return outcome;
    rework = outcome.rework;
    if ('acceptanceRefused' in outcome && attempt === reworkLimit) return yield* T3.stop(rework);
    if (input.resume && attempt === 0) {
      yield* openRole('open-implementer', input, route.role, assignment.issue, { thread: worker });
    }
    previous = candidate;
  }
  return yield* T3.stop(`Rework limit reached. ${rework}`);
}

function* runCandidateRoute(input: Input, route: typeof setup.Type, candidate: Candidate, worker: T3Thread, attempt: number) {
  if (!route.taskRoute) return yield* evaluateCandidate(input, route, candidate, worker, attempt);
  const stage = attempt === 0 ? input.resume?.progress?.stage : undefined;
  return yield* evaluateConfiguredCandidate(route.taskRoute, {
    observe: stage => Effect.gen(() => observeCandidateRevision({ ...input, stage }, candidate, `review-ci-${attempt}-initial`)),
    restore: (stage, checked, purpose) => Effect.gen(() => restoreDecision({ ...input, stage }, candidate, checked, purpose, `resume-${purpose}`)),
    check: (stage, revisit, initial) => Effect.gen(() => recoverCandidateCi({ ...input, stage }, candidate, worker, attempt, initial, revisit)),
    decide: (stage, checked, purpose, revisit) => Effect.gen(() => decide({ ...input, stage }, route.project, candidate, checked, purpose, revisit ?? attempt, input.recheck?.ordinal)),
    accept: (checked, review, acceptance) => Effect.gen(() => acceptedResult(input, candidate, checked, review, acceptance, attempt)),
    ciFailure: checked => Effect.gen(() => ciRework(checked)),
  }, attempt, stage, stage !== undefined);
}

function* implementationWorker(input: Input, route: typeof setup.Type) {
  if (input.resume) {
    const worker = input.resume.worker;
    if (input.resume.recoveryHead || replacementCorrection(input)) {
      const stopped = yield* checkpoint('check-local-recovery-stop', Schema.Boolean, async () =>
        (await taskOperations(input.runtimeRoot)).saveQueueCandidateOnStop(input.configPath, input.assignment));
      if (stopped) return yield* T3.stop(savedForRestart);
      yield* openRole('open-implementer', input, route.role, input.assignment.issue, { thread: worker });
    }
    return { worker, bound: worker };
  }
  const { assignment, configPath } = input;
  const worker = yield* openRole('open-implementer', input, route.role, assignment.issue,
    worktreeTarget(route.project, route.model, `i247 implementer #${assignment.issue}`, `origin/${route.base}`, route.branch, true));
  const bound = yield* checkpoint('bind-implementer', workerType,
    async () => (await workerOps(input)).bindImplementation(configPath, assignment, worker));
  return { worker, bound };
}

function* pauseQueueCandidate(input: Input, attempt: number) {
  if (!input.assignment.run.endsWith(`/issue-${input.assignment.issue}`)) return false;
  return yield* pauseCandidate(input, attempt);
}

function pauseCandidate(input: Input, attempt: number) {
  return checkpoint(`candidate-stop-${attempt}`, Schema.Boolean, async () => {
    const operations = await taskOperations(input.runtimeRoot);
    return operations.saveQueueCandidateOnStop(input.configPath, input.assignment, attempt === 0 ? input.resume?.progress ?? undefined : undefined);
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
  const route = yield* recheckRoute(input, recheck);
  if (route) return yield* configuredRecheck(input, recheck, route);
  let checked = yield* candidateCi(input, candidate, 'ci-recheck');
  if (checked.reason === 'retained_ci_base_changed') {
    checked = yield* candidateCi(input, candidate, 'ci-recheck-new-base');
  }
  if (checked.status !== 'success') return yield* T3.stop(`Candidate recheck CI ${checked.status}: ${checked.reason}`);
  const review = yield* decide(input, project, candidate, checked, 'review', 0, ordinal);
  if (!review.approved) return yield* T3.stop(`Candidate recheck review refused: ${review.publication}`);
  const acceptance = yield* decide(input, project, candidate, checked, 'acceptance', 0, ordinal);
  if (!acceptance.approved) return yield* T3.stop(`Candidate recheck acceptance refused: ${acceptance.publication}`);
  return { status: 'accepted', requirements: input.assignment.requirements, ...candidate, ci: checked, review: review.publication, acceptance: acceptance.publication };
}

function* recheckRoute(input: Input, recheck: typeof recheckType.Type) {
  if (!recheck.declarative) return undefined;
  const route = yield* checkpoint('recheck-route', setup, async () =>
    (await workerOps(input)).implementationRoute(input.configPath, input.assignment.issue));
  return route.taskRoute;
}

function* configuredRecheck(input: Input, recheck: typeof recheckType.Type, route: typeof taskRoute.Type) {
  const { candidate, project, ordinal } = recheck;
  const delivery = route.stages.find(stage => stage.operation === 'delivery');
  if (recheck.correction) return yield* correctDeliveryCandidate(input, recheck, delivery, recheck.correction);
  const target = delivery?.transitions.find(edge => edge.when === 'base-ci-refresh-required');
  if (!target) return yield* T3.stop('The delivery route has no base CI refresh transition.');
  const worker = yield* assignedWorker(input);
  const outcome = yield* evaluateConfiguredCandidate(route, {
    observe: stage => Effect.gen(() => observeCandidateRevision({ ...input, stage }, candidate, `ci-recheck-${ordinal}-initial`)),
    check: (stage, _revisit, initial) => Effect.gen(() => recoverNamedCandidateCi({ ...input, stage }, candidate, worker, 'ci-recheck', initial)),
    decide: (stage, checked, purpose) => Effect.gen(() => decide({ ...input, stage }, project, candidate, checked, purpose, 0, ordinal)),
    accept: (checked, review, acceptance) => Effect.gen(() => acceptedResult(input, candidate, checked, review, acceptance, 0)),
    ciFailure: checked => Effect.gen(() => ciRework(checked)),
  }, 0, target.to);
  if ('rework' in outcome) return yield* correctDeliveryCandidate(input, recheck, delivery, outcome.rework);
  return outcome;
}

function* correctDeliveryCandidate(input: Input, recheck: typeof recheckType.Type, delivery: typeof taskRoute.Type.stages[number] | undefined, reason: string) {
  const route = yield* checkpoint('delivery-correction-route', setup, async () =>
    (await workerOps(input)).implementationRoute(input.configPath, input.assignment.issue));
  if (!delivery?.transitions.some(edge => edge.when === 'candidate-changes-required' && edge.to === route.taskRoute?.initial)) {
    return yield* T3.stop(reason);
  }
  const worker = yield* assignedWorker(input);
  const bound = yield* openRole('open-implementer', input, route.role, input.assignment.issue, { thread: worker });
  const reworkLimit = route.reworkLimit === 'infinite' ? maximumDeliveryCorrections : Math.min(route.reworkLimit, maximumDeliveryCorrections);
  return yield* implementationPasses(input, { ...route, reworkLimit }, worker, bound, { candidate: recheck.candidate, rework: reason });
}

function assignedWorker(input: Input) {
  return checkpoint('delivery-assigned-worker', workerType, async () =>
    (await workerOps(input)).assignedImplementationWorker(input.configPath, input.assignment));
}

function* acceptedResult(input: Input, candidate: Candidate, checked: typeof ci.Type, review: string, acceptance: string, attempt: number) {
  const { configPath, assignment } = input;
  // Queue delivery checks the live revision and both publications before any merge.
  if (assignment.run.endsWith(`/issue-${assignment.issue}`)) return { status: 'accepted', requirements: assignment.requirements, ...candidate, ci: checked, review, acceptance };
  const admission = yield* checkpoint(`delivery-admission-${attempt}`, Schema.Struct({ review: Schema.String, acceptance: Schema.String, ci }),
    async signal => (await decisions(input)).checkWorkflowDeliveryAdmission(configPath, assignment, candidate, signal));
  return { status: 'accepted', requirements: assignment.requirements, ...candidate, ...admission };
}

function* startCandidateReview(input: Input, project: string, candidate: Candidate, attempt: number) {
  const initial = yield* observeCandidateRevision(input, candidate, `ci-${attempt}-initial`);
  if (!initial.base || !initial.tested || !['pending', 'no-run'].includes(initial.status)) return { initial };
  const review = yield* decide(input, project, candidate, initial, 'review', attempt);
  return { initial, review };
}

function observeCandidateRevision(input: Input, candidate: Candidate, key: string) {
  return candidateCheckpoint(input, key, ci, signal => readCandidateCi(input, candidate, signal, true));
}

function* decide(input: Input, project: string, candidate: Candidate, checked: typeof ci.Type, purpose: 'review' | 'acceptance', attempt: number, recheck?: number) {
  const original = attempt ? `${purpose}-${attempt}` : purpose;
  const key = recheck ? `${purpose}-recheck-${recheck}${attempt ? `-${attempt}` : ''}` : original;
  const { configPath, assignment } = input;
  const progress = { ...checked, delivery: false };
  const restored = yield* restoreDecision(input, candidate, checked, purpose, key);
  if (restored) return restored;
  const role = yield* candidateCheckpoint(input, `route-${key}`, verdictRoute, async () => (await decisions(input)).decisionRoute(configPath, purpose), { progress });
  const execution = createHash('sha256').update(assignment.run).digest('hex');
  const target = worktreeTarget(project, role.model, `i247 ${key} #${assignment.issue}`, candidate.head, `i247/issue-${assignment.issue}-${key}-${execution}`, false);
  const thread = yield* openRole(`briefing-${key}`, input, role.role, assignment.issue, target, purpose);
  if (assignment.run.endsWith(`/issue-${assignment.issue}`)) {
    yield* candidateCheckpoint(input, `before-decision-${key}`, Schema.Boolean, async () => true, { progress });
  }
  const { base, tested } = checked;
  if (!base || !tested) return yield* T3.stop('Decision lacks a verified base or tested revision.');
  const submitted = yield* askDecision(input, key, purpose, thread, [
    `Check https://github.com/${candidate.repository}/pull/${candidate.pr} against approved issue #${assignment.issue}. Inspect head ${candidate.head} against base ${base}. ${checked.status === 'success' ? `Exact CI tested ${tested} at ${checked.run}.` : `Exact CI is pending for ${tested}.`}`,
    purpose === 'review' ? 'Independently verify technical correctness.' : 'Independently verify product acceptance criteria. Include a nonempty ## Checked section in the notes.',
  ].join('\n'), progress);
  return yield* candidateCheckpoint(input, `record-${key}`, publication,
    async signal => {
      try {
        return await (await decisions(input)).publishWorkflowDecision(configPath, assignment, candidate, purpose, submitted.thread, attempt, recheck, signal, { base, tested, correction: submitted.correction });
      } catch (error) {
        signal.throwIfAborted();
        if (input.stage && decisionRevisionChanged(error)) {
          return { approved: false, publication: 'The exact CI revision changed before publication. Recheck current base and tested SHA before resubmitting.' };
        }
        throw error;
      }
    },
    { progress, finish: true });
}

function* askDecision(input: Input, key: string, purpose: 'review' | 'acceptance', thread: T3Thread, brief: string, progress: typeof ci.Type & { delivery: boolean }) {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const module = new URL('../publication/workflow-decisions.js', input.runtimeRoot).href;
  const script = "import {readFileSync} from 'node:fs'; const [module, config, purpose] = process.argv.slice(1); const {validateWorkflowDecision} = await import(module); try { const error = validateWorkflowDecision(config, purpose, JSON.parse(readFileSync(0, 'utf8'))); if (error) throw new Error(error); console.log('Decision valid'); } catch (error) { console.error(error.message); process.exitCode = 1; }";
  const command = `node --input-type=module -e ${quote(script)} ${quote(module)} ${quote(input.configPath)} ${purpose} < decision.json`;
  let refusal: string | null = null;
  for (const correction of [false, true]) {
    const step = correction ? `${key}-correction` : key;
    const result: { thread: T3Thread; value: unknown } = yield* T3.agent(`decision-${step}`, {
      thread,
      brief: [brief, 'Write your proposed JSON object with notes and verdict to decision.json. Check it with:',
        command, 'Return those two fields after validation succeeds. Leave publication to the workflow.',
        ...(refusal ? [`Your previous response was refused: ${refusal} Correct it here and retain your review findings in notes.`] : []),
      ].join('\n'),
      returns: Schema.Unknown,
    });
    refusal = yield* candidateCheckpoint(input, `validate-decision-${step}`, Schema.NullOr(Schema.String),
      async (): Promise<string | null> => (await decisions(input)).validateWorkflowDecision(input.configPath, purpose, result.value), { progress });
    if (!refusal) return { thread: result.thread, correction };
  }
  return yield* T3.stop(`The ${purpose} decision response could not be validated after correction. ${refusal}`);
}

function decisionRevisionChanged(error: unknown) {
  return error instanceof Error && [
    'Decision does not identify the current exact CI revision.',
    'Decision and delivery admission require current exact-candidate CI: merge_result_base_stale',
    'Decision and delivery admission require current exact-candidate CI: head_behind_main',
  ].includes(error.message);
}

function* restoreDecision(input: Input, candidate: Candidate, checked: typeof ci.Type, purpose: 'review' | 'acceptance', key: string) {
  if (!input.resume || !checked.base || !checked.tested) return null;
  const revision = { base: checked.base, tested: checked.tested };
  return yield* candidateCheckpoint(input, `restore-${key}`, Schema.NullOr(publication), async signal =>
    (await decisions(input)).restoreWorkflowDecision(input.configPath, input.assignment, candidate, purpose, revision, signal),
  { progress: { ...checked, delivery: false } });
}
