import type { FactoryConfig } from './config.js';

type Project = FactoryConfig;

/** Read the configured model with decision/topology/outcome references resolved.
 * Returns undefined for legacy projects. No state, assignment or command is changed.
 */
export function readWorkflow(_config: FactoryConfig, project: Project) {
  if (!project.workflow) return undefined;
  const outcomes = project.githubReadiness?.taskDefaults?.outcomes ?? [];
  const model = {
    initial: project.workflow.initial,
    stages: Object.fromEntries(Object.entries(project.workflow.stages).map(([id, stage]) => {
      const decision = 'decision' in stage.owner ? project.githubReadiness!.decisions![stage.owner.decision] : undefined;
      const roles = 'roles' in stage.owner ? stage.owner.roles : decision?.roles ?? [];
      const criteria = [...new Set([...stage.criteria, ...(decision ? [decision.criterion] : [])])];
      return [id, { ...stage, declaredRequires: stage.requires, roles: [...roles], criteria: criteria.map(key => ({ ...outcomes.find(row => row.id === key)! })), requires: [] as typeof outcomes }];
    })),
  };
  const preceding: string[] = [];
  for (const stage of workflowStages(model)) {
    const declared = project.workflow.stages[stage.id].requires;
    model.stages[stage.id].requires = (declared ?? preceding).map(key => ({ ...outcomes.find(row => row.id === key)! }));
    preceding.push(...stage.criteria.map(row => row.id));
  }
  return model;
}

export type Workflow = NonNullable<ReturnType<typeof readWorkflow>>;

/** Resolve an existing decision stage's configured prerequisites. */
export function decisionStage(model: Workflow | undefined, purpose: string) {
  return model ? workflowStages(model).find(stage => 'decision' in stage.owner && stage.owner.decision === purpose) : undefined;
}

/** A recorded native submission satisfies the result prerequisites for its head. */
export function reviewBeforeCi(config: FactoryConfig) {
  const workflow = config.workflow;
  if (workflow?.management) {
    const next = workflow.stages[workflow.initial].transitions.find(edge => edge.when === 'candidate-recorded')?.to;
    const owner = next && workflow.stages[next].owner;
    return Boolean(owner && 'decision' in owner && owner.decision === 'review');
  }
  const stage = decisionStage(readWorkflow(config, config), 'review');
  return stage !== undefined && stage.requires.every(row => row.source === 'result');
}

/** A base refresh cannot bypass evidence required to enter review. */
export function reviewEvidenceRequired(model: Workflow | undefined, passed: (row: Workflow['stages'][string]['requires'][number]) => boolean) {
  return decisionStage(model, 'review')?.requires.find(row => row.source !== 'ci' && !passed(row));
}

/** Follow configured forward edges once; return edges retain the existing evidence cycle. */
export function workflowStages(model: Workflow) {
  const seen = new Set<string>();
  const ordered: (Workflow['stages'][string] & { id: string })[] = [];
  function visit(id: string) {
    if (seen.has(id)) return;
    seen.add(id);
    const stage = model.stages[id];
    ordered.push({ ...stage, id });
    stage.transitions.forEach(edge => visit(edge.to));
  }
  visit(model.initial);
  return ordered;
}

/** Both admission and hints stop at the same first incomplete observed criterion. */
export function firstIncompleteWorkflowStage(stages: ReturnType<typeof workflowStages>, passed: (criterion: Workflow['stages'][string]['criteria'][number], stage: typeof stages[number]) => boolean) {
  for (const stage of stages) {
    const criterion = stage.criteria.find(row => !passed(row, stage));
    if (criterion) return { stage, criterion };
  }
}

/** Project observed evidence onto the configured stage, without granting readiness. */
export function observedWorkflowStage(model: Workflow | undefined, passed: Parameters<typeof firstIncompleteWorkflowStage>[1], delivered = false) {
  if (!model) return undefined;
  const stages = workflowStages(model);
  const terminals = stages.filter(stage => stage.terminal);
  const delivery = deliveryStages(model);
  const first = firstIncompleteWorkflowStage(stages, passed);
  const eligible = first?.criterion.source === 'ci' ? stages.find(stage => 'decision' in stage.owner && stage.requires.every(row => passed(row, stage)) && stage.criteria.some(row => !passed(row, stage))) : undefined;
  if (delivered) return terminals.length === 1 ? terminals[0].id : undefined;
  if (eligible) return eligible.id;
  if (first) return observedPredecessor(stages, first, passed)?.id;
  return delivery.length === 1 ? delivery[0].id : undefined;
}

function observedPredecessor(stages: ReturnType<typeof workflowStages>, first: NonNullable<ReturnType<typeof firstIncompleteWorkflowStage>>, passed: Parameters<typeof firstIncompleteWorkflowStage>[1]) {
  if (!('decision' in first.stage.owner)) return first.stage;
  const prerequisite = first.stage.requires.find(row => !passed(row, first.stage));
  if (!prerequisite) return first.stage;
  return stages[stages.indexOf(first.stage) - 1];
}

/** Preserve all delivery candidates so validation never chooses the first ambiguous route. */
export function deliveryStages(model: Workflow) {
  const stages = workflowStages(model);
  const terminals = stages.filter(stage => stage.terminal);
  if (terminals.length !== 1) return [];
  return stages.filter(stage => !stage.terminal && stage.transitions.some(edge => edge.to === terminals[0].id));
}

/** Resolve delivery roles only when one configured stage owns the route. */
export function deliveryStageRoles(model: Workflow): string[] {
  const delivery = deliveryStages(model);
  return delivery.length === 1 ? delivery[0].roles : [];
}
