import type { FactoryConfig } from './config.js';
import { configProblem } from './config-diagnostics.js';
import { deliveryStages, readWorkflow, workflowStages, type Workflow } from './workflow.js';

type Project = FactoryConfig;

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
      if (!Object.hasOwn(config.roles, role)) configProblem(`${at}.owner.roles[${i}]`, `Unknown workflow role: ${role}`, 'Name a configured role explicitly', Object.keys(config.roles));
    });
    if ('decision' in stage.owner && !Object.hasOwn(project.githubReadiness?.decisions ?? {}, stage.owner.decision)) {
      configProblem(`${at}.owner.decision`, `Unknown workflow decision: ${stage.owner.decision}`, 'Name a configured githubReadiness.decisions key', Object.keys(project.githubReadiness?.decisions ?? {})[0] ?? 'review');
    }
    stage.criteria.forEach((criterion, i) => {
      const outcomes = project.githubReadiness?.taskDefaults?.outcomes ?? [];
      if (!outcomes.some(row => row.id === criterion)) configProblem(`${at}.criteria[${i}]`, `Missing workflow criterion: ${criterion}`, 'Name a configured taskDefaults.outcomes ID', outcomes[0]?.id ?? 'TASK-IMPL');
    });
    stage.requires?.forEach((criterion, i) => {
      const outcomes = project.githubReadiness?.taskDefaults?.outcomes ?? [];
      if (!outcomes.some(row => row.id === criterion)) configProblem(`${at}.requires[${i}]`, `Missing workflow prerequisite: ${criterion}`, 'Name a configured taskDefaults.outcomes ID', outcomes[0]?.id ?? 'TASK-IMPL');
    });
    stage.transitions.forEach((transition, i) => stageReference(transition.to, `${at}.transitions[${i}].to`));
  }
  const model = readWorkflow(config, project)!;
  validateReachability(model, names, path);
  if (project.githubReadiness) validateDelivery(config, model, path);
}

function validateReachability(model: Workflow, names: string[], path: string) {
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

function validateDelivery(config: FactoryConfig, model: Workflow, path: string) {
  const terminals = workflowStages(model).filter(stage => stage.terminal);
  if (terminals.length !== 1) configProblem(`${path}.stages`, `${terminals.length ? 'Ambiguous' : 'Missing'} terminal workflow stage${terminals.length ? ': ' + terminals.map(stage => stage.id).join(', ') : ''}`, 'Configure exactly one terminal stage', { terminal: true });
  const candidates = deliveryStages(model);
  if (candidates.length !== 1) configProblem(`${path}.stages`, `${candidates.length ? 'Ambiguous' : 'Missing'} workflow delivery route${candidates.length ? ': ' + candidates.map(stage => stage.id).join(', ') : ''}`, 'Configure one non-terminal delivery stage with a transition to the terminal stage', { to: terminals[0].id, when: 'Delivery verified' });
  const stage = candidates[0], at = `${path}.stages.${stage.id}.owner`;
  if (!('roles' in stage.owner) || stage.roles.length !== 1) configProblem(at, 'Delivery route requires one explicit role owner', 'Set owner.roles to one configured delivery role', { roles: ['delivery-role'] });
  const role = stage.roles[0];
  for (const permission of ['github.update', 'delivery.execute'] as const) {
    if (!config.roles[role].permissions.includes(permission)) configProblem(`${at}.roles[0]`, `Workflow delivery role ${role} lacks ${permission}`, 'Explicit role permissions must authorize delivery; routing grants no authority', permission);
  }
}

function validateEntry(config: FactoryConfig, workflow: NonNullable<Project['workflow']>, path: string, stageReference: (id: string, at: string) => void) {
  workflow.entry?.roles.forEach((role, i) => {
    if (!Object.hasOwn(config.roles, role)) configProblem(`${path}.entry.roles[${i}]`, `Unknown workflow role: ${role}`, 'Name a configured role explicitly', Object.keys(config.roles));
    for (const permission of ['github.update', 'task.assign'] as const) {
      if (!config.roles[role].permissions.includes(permission)) configProblem(`${path}.entry.roles[${i}]`, `Workflow entry role ${role} lacks ${permission}`, 'Explicit pre-assignment actors require assignment authority; entrypoint and parent grant none', permission);
    }
  });
  for (const [type, stage] of Object.entries(workflow.entry?.startsWith ?? {})) stageReference(stage, `${path}.entry.startsWith.${type}`);
}
