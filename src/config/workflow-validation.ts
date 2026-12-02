import type { FactoryConfig } from './config.js';
import { configProblem } from './diagnostics.js';
import { deliveryStageRoles, deliveryStages, readWorkflow, workflowStages, type Workflow } from './workflow.js';

type Project = FactoryConfig;

/** Validate only configured references and reachability, not runtime process state. */
export function validateWorkflow(config: FactoryConfig, project: Project, path: string) {
  const workflow = project.workflow;
  validateCarryoverMode(project);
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
  if (workflow.management) validateExecutableRoute(config, workflow, path);
}

function validateCarryoverMode(project: FactoryConfig) {
  if (project.delivery.carryCiAcrossCleanBaseMerge && (!project.workflow?.management || project.delivery.freshness !== 'head-contains-base')) {
    configProblem('delivery.carryCiAcrossCleanBaseMerge', 'CI carryover requires declarative head-contains-base delivery',
      'Set this field only on a declarative head-contains-base route', false);
  }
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

const outcomesByOperation = {
  implementation: ['candidate-recorded'],
  ci: ['exact-head-ci-passed', 'candidate-changes-required'],
  review: ['review-approved', 'review-requested-changes'],
  acceptance: ['product-accepted', 'product-rejected'],
  delivery: ['delivery-verified', 'candidate-changes-required', 'base-ci-refresh-required'],
} as const;

function validateExecutableRoute(config: FactoryConfig, workflow: NonNullable<Project['workflow']>, path: string) {
  const management = workflow.management!;
  const model = readWorkflow(config, config)!;
  validateManagementMode(config);
  const ready = declarativeReadiness(config);
  if (workflow.entry?.roles.length !== 1) configProblem(`${path}.entry.roles`, 'Assignment requires one role', 'Set exactly one role with task.assign and github.update', Object.keys(config.roles));
  validateEntryMode(workflow.entry, path);
  validateManagement(config, management, model, workflow.entry.roles[0], path);
  const operations = new Map<string, keyof typeof outcomesByOperation>();
  for (const stage of workflowStages(model)) {
    const at = `${path}.stages.${stage.id}`;
    if (stage.terminal) {
      if (stage.transitions.length) configProblem(`${at}.transitions`, 'Terminal stages cannot transition', 'Remove all outgoing transitions', []);
      if (stage.criteria.length) configProblem(`${at}.criteria`, 'Terminal stages cannot produce evidence', 'Move criteria to an executable stage that records them', []);
      continue;
    }
    const op = executableOperation(stage);
    if (!op) configProblem(`${at}.owner.decision`, 'Unsupported decision operation', 'Use review or acceptance', 'review');
    if ([...operations.values()].includes(op)) configProblem(at, `Ambiguous ${op} operation`, 'Bind the operation in one stage', op);
    operations.set(stage.id, op);
    validateOperationEdges(model, stage, op, at);
    validateOperationOwner(config, ready, stage, op, at);
    validateDecisionOwner(config, stage, at);
    validateEvidenceProducer(stage, op, at);
  }
  if (operations.get(model.initial) !== 'implementation') configProblem(`${path}.initial`, 'Initial stage must record implementation evidence', 'Point to the stage declaring TASK-IMPL', 'implementation');
  if (![...operations.values()].includes('review')) configProblem(`${path}.stages`, 'Missing independent review stage', 'Bind a stage to the configured review decision', { owner: { decision: 'review' } });
  validateForwardEvidence(model, operations, ready.taskDefaults!.outcomes, path);
  validateRecoveryEdges(model, operations, path);
}

function declarativeReadiness(config: FactoryConfig) {
  const ready = config.githubReadiness;
  if (!ready?.repository) configProblem('githubReadiness.repository', 'Missing task repository', 'Set the repository for READY polling', 'owner/repo');
  if (!ready.issueStateLabels?.['in-progress']?.name) {
    configProblem('githubReadiness.issueStateLabels.in-progress.name', 'Missing active-task label', 'Set the issue label used to count active work, then run i247 config labels', 'in-progress');
  }
  return ready;
}

function validateRecoveryEdges(model: Workflow, operations: ReadonlyMap<string, keyof typeof outcomesByOperation>, path: string) {
  const firstEvidenceStage = model.stages[model.initial].transitions.find(edge => edge.when === 'candidate-recorded')!.to;
  for (const [id, operation] of operations) {
    for (const [index, edge] of model.stages[id].transitions.entries()) {
      const target = operations.get(edge.to);
      const at = `${path}.stages.${id}.transitions[${index}].to`;
      if (['candidate-changes-required', 'review-requested-changes', 'product-rejected'].includes(edge.when) && target !== 'implementation') {
        configProblem(at, 'Candidate corrections and refused decisions require implementation', 'Point to the implementation stage for a new candidate revision', model.initial);
      }
      if (operation === 'delivery' && edge.when === 'base-ci-refresh-required' && edge.to !== firstEvidenceStage) {
        configProblem(at, 'Base refresh invalidates CI and review evidence', 'Restart at the first CI or review stage on the success path', firstEvidenceStage);
      }
    }
  }
}

function validateEvidenceProducer(stage: ExecutableStage, operation: keyof typeof outcomesByOperation, at: string) {
  const source = { implementation: 'result', ci: 'ci', review: 'review', acceptance: 'decision', delivery: null }[operation];
  const invalid = stage.criteria.findIndex(row => row.source !== source);
  if (invalid >= 0) configProblem(`${at}.criteria[${invalid}]`, `The ${operation} operation cannot produce ${stage.criteria[invalid].id}`,
    'Declare the criterion on the operation that records its evidence', source ?? []);
}

function validateManagementMode(config: FactoryConfig) {
  const launch = config.t3?.management;
  if (!launch) configProblem('t3.management', 'Missing workflow launch settings', 'Configure T3 environment, management ref and project', 'i247-management');
  if (launch.params.issue !== undefined) configProblem('t3.management.params.issue', 'Declarative management polls the READY queue', 'Remove issue from management params', { project: 'project-id' });
  if (config.tasks.maxActive === undefined) configProblem('tasks.maxActive', 'Declarative queue needs an active task limit', 'Set a positive slot count', 1);
  for (const field of ['intervals', 'periodicRoles'] as const) {
    if (launch[field]) configProblem(`t3.management.${field}`, 'Legacy management timing cannot be combined with declarative schedules', 'Move schedules to workflow.management.schedules', {});
  }
  for (const [role, settings] of Object.entries(config.roles)) {
    if (settings.observationIntervalMs !== undefined) configProblem(`roles.${role}.observationIntervalMs`, 'Unit-suffixed legacy cadence', 'Set every in workflow.management.schedules', '5m');
  }
  if (config.scheduling) configProblem('scheduling', 'External schedules and declarative management use separate execution modes', 'Remove scheduling from the management configuration', {});
}

function validateManagement(config: FactoryConfig, management: NonNullable<NonNullable<Project['workflow']>['management']>, model: Workflow, coordinator: string, path: string) {
  const configuredRole = (role: string, field: string) => {
    if (!Object.hasOwn(config.roles, role)) configProblem(field, `Unknown role: ${role}`, 'Use a configured role', Object.keys(config.roles));
  };
  const managed = new Set([management.entrypoint, coordinator, management.escalations.taskBlocked, ...deliveryStageRoles(model)]);
  if (!config.roles[management.entrypoint].permissions.includes('supervision.read')) {
    configProblem(`${path}.management.entrypoint`, 'Management entrypoint lacks supervision.read', 'Bind a configured role with supervision.read', Object.keys(config.roles));
  }
  for (const schedule of Object.values(management.schedules)) {
    if (schedule.session === 'managed') managed.add(schedule.run);
  }
  const recipient = (role: string, field: string) => {
    configuredRole(role, field);
    if (!managed.has(role)) configProblem(field, 'Recipient has no managed thread', 'Use a management route role or add a managed schedule for the recipient', management.entrypoint);
  };
  configuredRole(management.escalations.taskBlocked, `${path}.management.escalations.taskBlocked`);
  for (const [id, schedule] of Object.entries(management.schedules)) {
    const at = `${path}.management.schedules.${id}`;
    configuredRole(schedule.run, `${at}.run`);
    if (schedule.session === 'separate' && config.roles[schedule.run].sensors?.length) {
      configProblem(`roles.${schedule.run}.sensors`, 'Separate passes do not read scheduled sensors', 'Remove the list or schedule the role in a managed session', []);
    }
    if (schedule.reportTo !== undefined) {
      if (schedule.session !== 'separate') configProblem(`${at}.reportTo`, 'Managed passes already report in their thread', 'Remove reportTo or use a separate session', management.entrypoint);
      recipient(schedule.reportTo, `${at}.reportTo`);
    }
  }
}

type ExecutableStage = ReturnType<typeof workflowStages>[number];

function executableOperation(stage: ExecutableStage) {
  if ('check' in stage.owner) return 'ci';
  if ('decision' in stage.owner) return stage.owner.decision === 'review' || stage.owner.decision === 'acceptance' ? stage.owner.decision : undefined;
  return stage.criteria.some(row => row.id === 'TASK-IMPL') ? 'implementation' : 'delivery';
}

function validateOperationEdges(model: Workflow, stage: ExecutableStage, op: keyof typeof outcomesByOperation, at: string) {
  const expected: readonly string[] = outcomesByOperation[op];
  const seen = new Set<string>();
  for (const [index, edge] of stage.transitions.entries()) {
    const field = `${at}.transitions[${index}]`;
    if (!expected.includes(edge.when) || seen.has(edge.when)) configProblem(`${field}.when`, `Unsupported or duplicate outcome: ${edge.when}`, 'Choose an unused engine outcome for this operation', expected);
    if (model.stages[edge.to].terminal !== (edge.when === 'delivery-verified')) configProblem(`${field}.to`, 'Terminal stages require verified delivery', 'Point delivery-verified to the terminal stage and every other outcome to an executable stage', edge.to);
    seen.add(edge.when);
  }
  for (const outcome of expected) {
    if (!seen.has(outcome)) {
      const to = outcome === 'base-ci-refresh-required'
        ? model.stages[model.initial].transitions.find(edge => edge.when === 'candidate-recorded')!.to
        : model.initial;
      configProblem(`${at}.transitions`, `Missing transition for ${outcome}`, 'Add a transition for this engine outcome', { when: outcome, to });
    }
  }
}

function validateOperationOwner(config: FactoryConfig, ready: NonNullable<FactoryConfig['githubReadiness']>, stage: ExecutableStage, op: keyof typeof outcomesByOperation, at: string) {
  if (op === 'implementation' && (stage.roles.length !== 1 || !config.roles[stage.roles[0]].permissions.includes('work.submit'))) {
    configProblem(`${at}.owner.roles`, 'Implementation needs one authorized role', 'Set one configured role with work.submit', Object.keys(config.roles));
  }
  if (op === 'ci' && (!stage.criteria.some(row => row.id === 'TASK-CHECK' && row.source === 'ci') || !ready.ciSource || !ready.requiredChecks.length)) {
    configProblem(`${at}.criteria`, 'CI needs exact-head check evidence', 'Declare TASK-CHECK with source ci and configure githubReadiness.ciSource and requiredChecks', ['TASK-CHECK']);
  }
}

function validateDecisionOwner(config: FactoryConfig, stage: ExecutableStage, path: string) {
  if (!('decision' in stage.owner)) return;
  const name = stage.owner.decision;
  const policy = config.githubReadiness!.decisions![name];
  const field = `githubReadiness.decisions.${name}`;
  if (policy.kind !== 'agent') configProblem(`${field}.kind`, 'Decision stage needs an agent', 'Set kind to agent', 'agent');
  if (policy.roles.length !== 1 || !config.roles[policy.roles[0]].permissions.includes('github.decision')) {
    configProblem(`${field}.roles`, 'Decision needs one authorized agent role', 'Configure one role with github.decision', Object.keys(config.roles));
  }
  if (stage.criteria.some(row => row.id !== policy.criterion)) {
    configProblem(`${path}.criteria`, 'Decision stage criteria must match its policy', 'Omit criteria or list the policy criterion', [policy.criterion]);
  }
}

function validateForwardEvidence(model: Workflow, operations: ReadonlyMap<string, keyof typeof outcomesByOperation>, outcomes: NonNullable<NonNullable<FactoryConfig['githubReadiness']>['taskDefaults']>['outcomes'], path: string) {
  const required = new Set(['TASK-IMPL', 'TASK-CHECK', ...outcomes.filter(row => row.requiredForDelivery || row.source === 'review').map(row => row.id)]);
  const acceptanceInputs = ['TASK-CHECK', ...outcomes.filter(row => row.source === 'review').map(row => row.id)];
  const evidence = new Set<string>();
  const visited = new Set<string>();
  let id = model.initial;
  while (!visited.has(id)) {
    visited.add(id);
    const stage = model.stages[id];
    const operation = operations.get(id);
    if (!operation) return;
    const prerequisites = new Set(stage.declaredRequires);
    const missing = [...prerequisites].find(row => !evidence.has(row))
      ?? (operation === 'acceptance' ? acceptanceInputs.find(row => !evidence.has(row)) : undefined)
      ?? (operation === 'delivery' ? [...required].find(row => !evidence.has(row) || !prerequisites.has(row)) : undefined);
    if (missing) configProblem(`${path}.stages.${id}.requires`, `Missing preceding evidence: ${missing}`, 'Route successful stages through the producer and declare delivery prerequisites', [...required]);
    stage.criteria.forEach(row => evidence.add(row.id));
    id = stage.transitions.find(edge => edge.when === outcomesByOperation[operation][0])!.to;
  }
  configProblem(`${path}.stages.${id}.transitions`, 'Successful route cycles without verified delivery', 'Route success toward delivery and a terminal stage', 'delivery');
}

function validateEntryMode(entry: NonNullable<NonNullable<Project['workflow']>['entry']>, path: string) {
  if (entry.startsWith) configProblem(`${path}.entry.startsWith`, 'Per-task routes are unsupported', 'Remove this field and use workflow.initial', 'implementation');
}
