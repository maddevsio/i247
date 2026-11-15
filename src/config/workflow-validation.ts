import type { FactoryConfig } from './config.js';
import { configProblem } from './config-diagnostics.js';
import { readWorkflow } from './workflow.js';

type Project = FactoryConfig['projects'][string];

/** Validate only configured references and reachability, not runtime process state. */
export function validateWorkflow(config: FactoryConfig, project: Project, path: string) {
  const workflow = project.workflow;
  if (!workflow) return;
  const names = Object.keys(workflow.stages);
  const stageReference = (id: string, at: string) => {
    if (!Object.hasOwn(workflow.stages, id)) configProblem(at, `Unknown workflow stage: ${id}`, 'Name an existing workflow stage', names[0]);
  };
  validateEntry(config, workflow, path, stageReference);
  stageReference(workflow.initial, `${path}.initial`);
  for (const [id, stage] of Object.entries(workflow.stages)) {
    const at = `${path}.stages.${id}`;
    if ('roles' in stage.owner) stage.owner.roles.forEach((role, i) => {
      if (!Object.hasOwn(config.roles, role)) configProblem(`${at}.owner.roles[${i}]`, `Unknown workflow role: ${role}`, 'Name a configured role', config.topology.coordinator);
    });
    if ('decision' in stage.owner && !Object.hasOwn(project.githubReadiness?.decisions ?? {}, stage.owner.decision)) {
      configProblem(`${at}.owner.decision`, `Unknown workflow decision: ${stage.owner.decision}`, 'Name a configured githubReadiness.decisions key', Object.keys(project.githubReadiness?.decisions ?? {})[0] ?? 'review');
    }
    stage.criteria.forEach((criterion, i) => {
      const outcomes = project.githubReadiness?.taskDefaults?.outcomes ?? [];
      if (!outcomes.some(row => row.id === criterion)) configProblem(`${at}.criteria[${i}]`, `Missing workflow criterion: ${criterion}`, 'Name a configured taskDefaults.outcomes ID', outcomes[0]?.id ?? 'TASK-IMPL');
    });
    stage.transitions.forEach((transition, i) => stageReference(transition.to, `${at}.transitions[${i}].to`));
  }
  const model = readWorkflow(config, project)!;
  const reached = new Set<string>();
  const pending = [model.initial];
  while (pending.length) {
    const id = pending.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    pending.push(...model.stages[id].transitions.map(edge => edge.to));
  }
  for (const id of names) {
    if (!reached.has(id)) configProblem(`${path}.stages.${id}`, `Unreachable workflow stage: ${id}`, `Add a transition reachable from ${model.initial} or remove the stage`, { to: id, when: 'Describe the entry condition' });
  }
}

function validateEntry(config: FactoryConfig, workflow: NonNullable<Project['workflow']>, path: string, stageReference: (id: string, at: string) => void) {
  workflow.entry?.roles.forEach((role, i) => {
    if (!Object.hasOwn(config.roles, role)) configProblem(`${path}.entry.roles[${i}]`, `Unknown workflow role: ${role}`, 'Name a configured role', config.topology.coordinator);
  });
  for (const [type, stage] of Object.entries(workflow.entry?.startsWith ?? {})) stageReference(stage, `${path}.entry.startsWith.${type}`);
}
