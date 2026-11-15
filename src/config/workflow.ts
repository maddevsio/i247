import type { FactoryConfig } from './config.js';

type Project = FactoryConfig['projects'][string];

/** Read the configured model with decision/topology/outcome references resolved.
 * Returns undefined for legacy projects. No state, assignment or command is changed.
 */
export function readWorkflow(config: FactoryConfig, project: Project) {
  if (!project.workflow) return undefined;
  const outcomes = project.githubReadiness?.taskDefaults?.outcomes ?? [];
  return {
    initial: project.workflow.initial,
    stages: Object.fromEntries(Object.entries(project.workflow.stages).map(([id, stage]) => {
      const decision = 'decision' in stage.owner ? project.githubReadiness!.decisions![stage.owner.decision] : undefined;
      const roles = 'roles' in stage.owner ? stage.owner.roles : decision?.roles ?? [config.topology.coordinator];
      const criteria = [...new Set([...stage.criteria, ...(decision ? [decision.criterion] : [])])];
      return [id, { ...stage, roles: [...roles], criteria: criteria.map(key => ({ ...outcomes.find(row => row.id === key)! })) }];
    })),
  };
}

export type Workflow = NonNullable<ReturnType<typeof readWorkflow>>;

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
  return (delivered ? stages.find(stage => stage.terminal) : firstIncompleteWorkflowStage(stages, passed)?.stage
    ?? stages.find(stage => !('roles' in stage.owner) && !('decision' in stage.owner) && !stage.terminal))?.id;
}

/** Roles of the delivery stage: the non-terminal stage whose forward transition reaches the terminal stage. */
export function deliveryStageRoles(model: Workflow): string[] {
  const stages = workflowStages(model);
  const terminal = stages.find(stage => stage.terminal);
  if (!terminal) return [];
  const delivery = stages.find(stage => stage.transitions.some(edge => edge.to === terminal.id));
  return delivery ? delivery.roles : [];
}
