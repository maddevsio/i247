export const taskRoute = Schema.Struct({
  initial: Schema.String,
  stages: Schema.Array(Schema.Struct({
    id: Schema.String, operation: Schema.String,
    transitions: Schema.Array(Schema.Struct({ when: Schema.String, to: Schema.String })),
  })),
});

type Stage = typeof taskRoute.Type.stages[number];
type Decision = { publication: string; approved: boolean };
type Purpose = 'review' | 'acceptance';
type Checks = { status: string; base: string | null; tested: string | null; rework?: string | null };
type Operations<Ci extends Checks, Accepted> = {
  observe(stage: string): T3Effect<Ci>;
  restore?(stage: string, checked: Ci, purpose: Purpose): T3Effect<Decision | null>;
  check(stage: string, revisit?: number, initial?: Ci): T3Effect<Ci>;
  decide(stage: string, checked: Ci, purpose: Purpose, revisit?: number): T3Effect<Decision>;
  accept(checked: Ci, review: string, acceptance: string): T3Effect<Accepted>;
  ciFailure(checked: Ci): T3Effect<{ rework: string }>;
};

function nextStage(stage: Stage, outcome: string) {
  return stage.transitions.find(edge => edge.when === outcome)?.to;
}

function decisionEdge(stage: Stage, purpose: Purpose, decision: Decision) {
  if (purpose === 'review') return nextStage(stage, decision.approved ? 'review-approved' : 'review-requested-changes');
  return nextStage(stage, decision.approved ? 'product-accepted' : 'product-rejected');
}

export function* evaluateConfiguredCandidate<Ci extends Checks, Accepted>(
  route: typeof taskRoute.Type, operations: Operations<Ci, Accepted>, attempt: number, start?: string, resume = false,
) {
  const stages = new Map(route.stages.map(stage => [stage.id, stage]));
  const first = nextStage(stages.get(route.initial)!, 'candidate-recorded');
  const state: Evaluation<Ci> = {
    id: start ?? first,
    reworkTarget: route.stages.find(stage => stage.operation === 'ci')?.transitions.find(edge => edge.when === 'candidate-changes-required')?.to,
    decisions: { review: '', acceptance: '' },
    rework: 'Update the candidate for the recorded requirements.',
  };
  if (resume && first) yield* restorePrecedingEvidence(stages, operations, state, first);
  const visits = new Set<string>();
  const visitLimit = route.stages.length * 2;
  for (let visit = 0; state.id && visit < visitLimit; visit++) {
    const stage = stages.get(state.id)!;
    const revisit = visits.has(stage.id) ? attempt * visitLimit + visit : undefined;
    visits.add(stage.id);
    switch (stage.operation) {
      case 'implementation':
        return { rework: state.rework };
      case 'delivery':
        return yield* admit(operations, state.checked, state.decisions);
      case 'ci':
        yield* advanceCi(stage, revisit, operations, state);
        break;
      case 'review':
      case 'acceptance':
        yield* advanceDecision(stage, stage.operation, revisit, operations, state);
        break;
      default:
        return yield* T3.stop(`Unexpected task stage ${stage.id} before verified delivery.`);
    }
  }
  return yield* T3.stop(`Configured transition budget exhausted at ${state.id}. ${state.rework}`);
}

type Evaluation<Ci> = {
  id?: string; reworkTarget?: string; checked?: Ci; initial?: Ci; reviewed?: Ci;
  decisions: Record<Purpose, string>; rework: string;
};

function* advanceCi<Ci extends Checks, Accepted>(stage: Stage, revisit: number | undefined, operations: Operations<Ci, Accepted>, state: Evaluation<Ci>) {
  const checked = yield* operations.check(stage.id, revisit, state.initial);
  state.checked = checked;
  state.initial = undefined;
  if (checked.status !== 'success') {
    state.rework = (yield* operations.ciFailure(checked)).rework;
    state.id = nextStage(stage, 'candidate-changes-required');
  } else if (state.reviewed && (state.reviewed.base !== checked.base || state.reviewed.tested !== checked.tested)) {
    state.rework = 'The exact CI revision changed during review. Refresh the candidate and submit it for review.';
    state.id = nextStage(stage, 'candidate-changes-required');
  } else {
    state.id = nextStage(stage, 'exact-head-ci-passed');
  }
}

function* advanceDecision<Ci extends Checks, Accepted>(stage: Stage, purpose: Purpose, revisit: number | undefined,
  operations: Operations<Ci, Accepted>, state: Evaluation<Ci>) {
  if (!state.checked && purpose === 'review') state.initial = yield* operations.observe(stage.id);
  const revision = state.checked ?? state.initial;
  if (revision?.rework) return yield* sendObservedRework(operations, state, revision);
  if (!revision?.base || !revision.tested || (purpose === 'acceptance' && revision.status !== 'success')) {
    return yield* T3.stop('Configured decision lacks current CI evidence.');
  }
  const decision = yield* operations.decide(stage.id, revision, purpose, revisit);
  recordDecision(state, purpose, decision, revision);
  state.rework = `${purpose} refused the candidate: ${decision.publication}`;
  state.id = decisionEdge(stage, purpose, decision);
}

function* sendObservedRework<Ci extends Checks, Accepted>(operations: Operations<Ci, Accepted>, state: Evaluation<Ci>, revision: Ci) {
  state.rework = (yield* operations.ciFailure(revision)).rework;
  state.id = state.reworkTarget;
}

function recordDecision<Ci>(state: Evaluation<Ci>, purpose: Purpose, decision: Decision, revision: Ci) {
  state.decisions[purpose] = decision.approved ? decision.publication : '';
  if (purpose === 'review') state.reviewed = decision.approved ? revision : undefined;
}

function* restorePrecedingEvidence<Ci extends Checks, Accepted>(
  stages: ReadonlyMap<string, Stage>, operations: Operations<Ci, Accepted>, state: Evaluation<Ci>, first: string,
) {
  const saved = state.id;
  if (!saved || !operations.restore) return;
  for (let id: string | undefined = first; id && id !== saved;) {
    const stage = stages.get(id)!;
    if (stage.operation === 'ci') {
      yield* advanceCi({ ...stage, id: saved }, undefined, operations, state);
      if (state.checked?.status !== 'success') return;
      id = nextStage(stage, 'exact-head-ci-passed');
      continue;
    }
    if (stage.operation !== 'review' && stage.operation !== 'acceptance') break;
    const revision = state.checked ?? (state.initial ??= yield* operations.observe(saved));
    if (revision.rework) return yield* sendObservedRework(operations, state, revision);
    const decision = yield* operations.restore(saved, revision, stage.operation);
    if (!decision?.approved) {
      state.id = id;
      return;
    }
    recordDecision(state, stage.operation, decision, revision);
    id = decisionEdge(stage, stage.operation, decision);
  }
  state.id = saved;
}

function* admit<Ci extends Checks, Accepted>(operations: Operations<Ci, Accepted>, checked: Ci | undefined, decisions: Record<Purpose, string>) {
  if (checked?.status !== 'success' || !decisions.review) return yield* T3.stop('Configured delivery lacks current CI or review evidence.');
  return yield* operations.accept(checked, decisions.review, decisions.acceptance);
}
