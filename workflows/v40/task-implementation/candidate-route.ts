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
type Checks = { status: string };
type Operations<Ci extends Checks, Accepted> = {
  check(stage: string, revisit?: number): T3Effect<Ci>;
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
  route: typeof taskRoute.Type, operations: Operations<Ci, Accepted>, attempt: number, start?: string,
) {
  const stages = new Map(route.stages.map(stage => [stage.id, stage]));
  let id = start ?? nextStage(stages.get(route.initial)!, 'candidate-recorded');
  let checked: Ci | undefined;
  let rework = 'Update the candidate for the recorded requirements.';
  const decisions = { review: '', acceptance: '' };
  const visits = new Set<string>();
  const visitLimit = route.stages.length * 2;
  for (let visit = 0; id && visit < visitLimit; visit++) {
    const stage = stages.get(id)!;
    const revisit = visits.has(id) ? attempt * visitLimit + visit : undefined;
    visits.add(id);
    switch (stage.operation) {
      case 'implementation':
        return { rework };
      case 'delivery':
        return yield* admit(operations, checked, decisions);
      case 'ci': {
        checked = yield* operations.check(stage.id, revisit);
        if (checked.status !== 'success') rework = (yield* operations.ciFailure(checked)).rework;
        id = nextStage(stage, checked.status === 'success' ? 'exact-head-ci-passed' : 'candidate-changes-required');
        break;
      }
      case 'review':
      case 'acceptance': {
        if (checked?.status !== 'success') return yield* T3.stop('Configured decision lacks current CI evidence.');
        const purpose = stage.operation;
        const decision = yield* operations.decide(stage.id, checked, purpose, revisit);
        decisions[purpose] = decision.approved ? decision.publication : '';
        rework = `${purpose} refused the candidate: ${decision.publication}`;
        id = decisionEdge(stage, purpose, decision);
        break;
      }
      default:
        return yield* T3.stop(`Unexpected task stage ${id} before verified delivery.`);
    }
  }
  return yield* T3.stop(`Configured transition budget exhausted at ${id}. ${rework}`);
}

function* admit<Ci extends Checks, Accepted>(operations: Operations<Ci, Accepted>, checked: Ci | undefined, decisions: Record<Purpose, string>) {
  if (checked?.status !== 'success' || !decisions.review) return yield* T3.stop('Configured delivery lacks current CI or review evidence.');
  return yield* operations.accept(checked, decisions.review, decisions.acceptance);
}
