import { model, openRole, runtime, scope, taskOperations } from '../v9/shared.ts';

const submission = Schema.Struct({ pr: Schema.Number, head: Schema.String });
const candidateType = Schema.Struct({ ...submission.fields, repository: Schema.String });
const workerType = Schema.Struct({ threadId: Schema.String, environment: Schema.String });
const setup = Schema.Struct({ role: Schema.String, project: Schema.String, repository: Schema.String, base: Schema.String, branch: Schema.String, reworkLimit: Schema.Union([Schema.Number, Schema.Literal("infinite")]), model });
const verdictRoute = Schema.Struct({ role: Schema.String, positive: Schema.String, negative: Schema.String, model });
const publication = Schema.Struct({ publication: Schema.String, approved: Schema.Boolean });
const ci = Schema.Struct({
  rework: Schema.NullOr(Schema.String), waitMs: Schema.Number, attempts: Schema.Number, wait: Schema.Boolean,
  status: Schema.String, tested: Schema.NullOr(Schema.String), reason: Schema.String, run: Schema.NullOr(Schema.String), base: Schema.NullOr(Schema.String),
});
const decisionValue = Schema.Struct({ notes: Schema.String, verdict: Schema.String, head: Schema.String, base: Schema.String, tested: Schema.String });
const recheckType = Schema.Struct({ candidate: candidateType, ordinal: Schema.Number, project: Schema.String });
type Input = typeof runtime.Type & { assignment: typeof scope.Type; recheck?: typeof recheckType.Type };
type Candidate = typeof candidateType.Type;

function checkpoint<T>(name: string, returns: T3Codec<T>, run: (signal: AbortSignal) => Promise<T>) {
  return T3.step(name, { returns }, Effect.tryPromise(run));
}

function workerOps(input: Input) {
  return import(new URL('../task/workflow-implementation.js', input.runtimeRoot).href) as Promise<typeof import('../../src/task/workflow-implementation.js')>;
}

function decisions(input: Input) {
  return import(new URL('../publication/workflow-decisions.js', input.runtimeRoot).href) as Promise<typeof import('../../src/publication/workflow-decisions.js')>;
}

export const task = T3.workflow('i247-task-implementation', {
  version: 5, payload: Schema.Struct({ ...runtime.fields, assignment: scope, recheck: Schema.optional(recheckType) }),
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
  const worker = yield* openRole('open-implementer', configPath, launcherPath, route.role, assignment.issue, {
    ...worktreeTarget(route.project, route.model, `i247 implementer #${assignment.issue}`, `origin/${route.base}`, route.branch, true),
  });
  const bound = yield* checkpoint('bind-implementer', workerType,
    async () => (await workerOps(input)).bindImplementation(configPath, assignment, worker));

  const seenHeads = new Set<string>();
  let previous: Candidate | undefined;
  let rework = '';
  const { reworkLimit } = route;
  for (let attempt = 0; reworkLimit === "infinite" || attempt <= reworkLimit; attempt++) {
    const prior = previous;
    if (prior) yield* checkpoint(`authorize-rework-${attempt}`, Schema.Boolean,
      async () => (await workerOps(input)).prepareImplementationRework(configPath, assignment, bound, prior));
    const work = yield* T3.agent(prior ? `rework-implementation-${attempt}` : 'implement-approved-issue', {
      thread: worker,
      brief: prior
        ? `Revise PR https://github.com/${prior.repository}/pull/${prior.pr} at ${prior.head}. ${rework} Stay within approved issue #${assignment.issue}. Run make quick and push a new commit to the same branch and PR. Return its number and full head SHA as pr and head. Leave CI, decisions and delivery to the workflow.`
        : `Implement only the approved scope at https://github.com/${route.repository}/issues/${assignment.issue}. Run make quick, push ${route.branch} and open one ready PR into ${route.base} with a separate Closes #${assignment.issue} line. Return pr and full head SHA. Leave CI, decisions and delivery to the workflow.`,
      returns: submission,
    });
    if (seenHeads.has(work.value.head)) return yield* T3.stop('The implementer returned an already evaluated head');
    const candidate = yield* checkpoint(`record-candidate-${attempt}`, candidateType, async () =>
      (await workerOps(input)).submitImplementation(configPath, assignment, work.thread, work.value, prior && { attempt, previous: prior }));
    seenHeads.add(candidate.head);
    const checked = yield* candidateCi(input, candidate, attempt);
    if (checked.status !== 'success') {
      if (!checked.rework) return yield* T3.stop(`Candidate CI ${checked.status}: ${checked.reason}${checked.run ? ` (${checked.run})` : ''}`);
      rework = `CI failed: ${checked.rework}`;
    } else {
      const review = yield* decide(input, route.project, candidate, checked, 'review', attempt);
      rework = `Review requested changes: ${review.publication}`;
      if (review.approved) {
        const acceptance = yield* decide(input, route.project, candidate, checked, 'acceptance', attempt);
        if (acceptance.approved) {
          return yield* acceptedResult(input, candidate, checked, review.publication, acceptance.publication, attempt);
        }
        rework = `Acceptance refused: ${acceptance.publication}`;
        if (attempt === reworkLimit) return yield* T3.stop(rework);
      }
    }
    previous = candidate;
  }
  return yield* T3.stop(`Rework limit reached. ${rework}`);
}

function* recheckCandidate(input: Input, recheck: typeof recheckType.Type) {
  const { candidate, project, ordinal } = recheck;
  const checked = yield* candidateCi(input, candidate, 0);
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

function* candidateCi(input: Input, candidate: Candidate, attempt: number) {
  const read = (dispatch: boolean) => async (signal: AbortSignal) => {
    const module = await import(new URL('../ci/workflow-ci.js', input.runtimeRoot).href) as typeof import('../../src/ci/workflow-ci.js');
    return module.checkWorkflowCi(input.configPath, input.assignment, candidate, dispatch, signal);
  };
  let state = yield* checkpoint(`ci-${attempt}-initial`, ci, read(true));
  const { attempts, waitMs } = state;
  const refreshed = new Set<string | null>();
  for (let poll = 1; poll <= attempts; poll++) {
    if (state.reason === 'merge_result_base_stale' && !refreshed.has(state.base)) {
      refreshed.add(state.base);
      state = yield* checkpoint(`ci-${attempt}-refresh-${poll}`, ci, read(true));
      continue;
    }
    if (!state.wait) break;
    yield* T3.wait(`ci-${attempt}-wait-${poll}`, { returns: Schema.String, timeout: `${waitMs} millis` });
    state = yield* checkpoint(`ci-${attempt}-poll-${poll}`, ci, read(false));
  }
  return state;
}

function* decide(input: Input, project: string, candidate: Candidate, checked: typeof ci.Type, purpose: 'review' | 'acceptance', attempt: number, recheck?: number) {
  const original = attempt ? `${purpose}-${attempt}` : purpose;
  const key = recheck ? `${purpose}-recheck-${recheck}` : original;
  const { configPath, launcherPath, assignment } = input;
  const role = yield* checkpoint(`route-${key}`, verdictRoute, async () => (await decisions(input)).decisionRoute(configPath, purpose));
  const target = worktreeTarget(project, role.model, `i247 ${key} #${assignment.issue}`, candidate.head, `i247/issue-${assignment.issue}-${key}`, false);
  const thread = yield* openRole(`briefing-${key}`, configPath, launcherPath, role.role, assignment.issue, target);
  const result = yield* T3.agent(`decision-${key}`, {
    thread,
    brief: [
      `Check https://github.com/${candidate.repository}/pull/${candidate.pr} against approved issue #${assignment.issue}. Inspect head ${candidate.head} against base ${checked.base}. Exact CI tested ${checked.tested} at ${checked.run}.`,
      purpose === 'review' ? 'Independently verify technical correctness.' : 'Independently verify product acceptance criteria. Include a nonempty ## Checked section in the notes.',
      `Return head, base, tested, notes and verdict ${role.positive} or ${role.negative}. Leave publication and edits to the workflow.`,
    ].join('\n'),
    returns: decisionValue,
  });
  return yield* checkpoint(`record-${key}`, publication,
    async signal => (await decisions(input)).publishWorkflowDecision(configPath, assignment, candidate, purpose, result.thread, attempt, recheck, signal));
}

function worktreeTarget(project: string, selectedModel: typeof model.Type, title: string, baseRef: string, branch: string, startFromOrigin: boolean): T3AgentTarget {
  return { project, model: selectedModel, title, workspace: { type: 'worktree', baseRef, branch, startFromOrigin } };
}
