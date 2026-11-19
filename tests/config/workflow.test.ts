import { deliveryStageRoles, observedWorkflowStage, readWorkflow } from '../../src/config/workflow.js';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { ConfigValidationError } from '../../src/config/config-diagnostics.js';
import { readFileSync } from 'node:fs';
import { configuration } from '../fixtures/config-fixture.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';

function current() {
  return parseConfig(parse(readFileSync('i247.yaml', 'utf8')), process.cwd());
}

it.each(['i247.yaml', 'i247.bootstrap.yaml'])('validates the current process in %s and resolves existing policy', file => {
  const config = parseConfig(parse(readFileSync(file, 'utf8')), dirname(resolve(file)));
  const project = [config][0];
  const model = readWorkflow(config, project)!;
  expect(model.initial).toBe('implementation');
  expect(model.stages.review.roles).toEqual(project.githubReadiness!.decisions!.review.roles);
  expect(model.stages.review.criteria).toEqual([project.githubReadiness!.taskDefaults!.outcomes[2]]);
  expect(model.stages.done.terminal).toBe(true);
  expect(model.stages.delivery.owner).toEqual({ roles: ['coordinator'] });
  expect(model.stages.delivery.roles).toEqual(['coordinator']);
  if (file === 'i247.yaml') {
    expect(model.stages.review.requires.map(row => row.id)).toEqual(['TASK-IMPL']);
    expect(model.stages.delivery.requires.map(row => row.id)).toEqual(['TASK-IMPL', 'TASK-CHECK', 'TASK-REVIEW']);
    expect(model.stages.acceptance).toBeUndefined();
    expect(project.githubReadiness!.decisions!.acceptance).toBeUndefined();
    expect(project.githubReadiness!.taskDefaults!.outcomes.map(row => row.id)).not.toContain('TASK-ACCEPTANCE');
    expect(model.stages.review.transitions).toContainEqual({ to: 'delivery', when: 'Review approves' });
  } else {
    expect(model.stages.review.requires.map(row => row.id)).toEqual(['TASK-IMPL', 'TASK-CHECK']);
    expect(model.stages.acceptance.transitions).toContainEqual({ to: 'implementation', when: 'Product acceptance rejects' });
  }
});

it('validates an alternative topology without a separate acceptor', () => {
  const file = 'tests/fixtures/workflow-no-acceptor.yaml';
  const config = parseConfig(parse(readFileSync(file, 'utf8')), dirname(resolve(file)));
  const model = readWorkflow(config, config)!;
  expect(observedWorkflowStage(model, () => false)).toBe('build');
  expect(observedWorkflowStage(model, () => true)).toBe('ship');
  expect(observedWorkflowStage(model, () => true, true)).toBe('done');
  expect(observedWorkflowStage(undefined, () => false)).toBeUndefined();
  expect(model.stages.inspect.roles).toEqual(['inspector']);
  expect(model.stages.ship.roles).toEqual(['lead']);
  expect(Object.keys(model.stages)).toEqual(['build', 'inspect', 'ship', 'done']);
});

it('uses explicit delivery prerequisites as required outcomes and defaults omitted review prerequisites to prior stages', () => {
  const config = current();
  config.githubReadiness!.taskDefaults!.outcomes.find(row => row.id === 'TASK-IMPL')!.requiredForDelivery = false;
  const parallel = readWorkflow(config, config)!;
  expect(observedWorkflowStage(parallel, row => row.id === 'TASK-IMPL')).toBe('review');
  expect(readinessForIssue({ ...config.githubReadiness!, workflow: parallel }, 8).outcomes.find(row => row.id === 'TASK-IMPL')!.requiredForDelivery).toBe(true);
  delete config.workflow!.stages.review.requires;
  expect(observedWorkflowStage(readWorkflow(config, config)!, row => row.id === 'TASK-IMPL')).toBe('ci');
  expect(readWorkflow(config, config)!.stages.review.requires.map(row => row.id)).toEqual(['TASK-IMPL', 'TASK-CHECK']);
  config.workflow!.stages.review.requires = ['TASK-IMPL', 'TASK-CHECK'];
  expect(readWorkflow(config, config)!.stages.review.requires.map(row => row.id)).toEqual(['TASK-IMPL', 'TASK-CHECK']);
});

it('keeps legacy configuration without a workflow and supports stages without readiness', () => {
  const config = configuration();
  expect(readWorkflow(parseConfig(config), config)).toBeUndefined();
  const project = config;
  delete project.githubReadiness;
  project.workflow = { initial: 'done', stages: { done: {
    owner: { roles: ['implementer'] }, entry: ['Assigned'], output: 'Finished', criteria: [], terminal: true, transitions: [],
  } } };
  const model = readWorkflow(parseConfig(config), project)!;
  expect(model.stages.done.criteria).toEqual([]);
  expect(observedWorkflowStage(model, () => true)).toBeUndefined();
  project.workflow.stages.done.requires = ['MISSING'];
  expect(() => parseConfig(config)).toThrow('Missing workflow prerequisite: MISSING');
});

it('resolves delivery stage roles from the configured workflow without role-name literals', () => {
  const config = current();
  expect(deliveryStageRoles(readWorkflow(config, config)!)).toEqual(['coordinator']);
  const alternative = parseConfig(parse(readFileSync('tests/fixtures/workflow-no-acceptor.yaml', 'utf8')), dirname(resolve('tests/fixtures/workflow-no-acceptor.yaml')));
  expect(deliveryStageRoles(readWorkflow(alternative, alternative)!)).toEqual(['lead']);
});

it('returns no delivery roles for a workflow without a terminal or delivery stage', () => {
  const config = configuration();
  const project = config;
  delete project.githubReadiness;
  project.workflow = { initial: 'done', stages: { done: { owner: { roles: ['implementer'] }, entry: ['Assigned'], output: 'Finished', criteria: [], terminal: true, transitions: [] } } };
  expect(deliveryStageRoles(readWorkflow(parseConfig(config), project)!)).toEqual([]);
  project.workflow = { initial: 'work', stages: { work: { owner: { roles: ['implementer'] }, entry: ['Assigned'], output: 'Worked', criteria: [], terminal: false, transitions: [] } } };
  expect(deliveryStageRoles(readWorkflow(parseConfig(config), project)!)).toEqual([]);
});

it.each([
  ['unreachable', 'stages.orphan', (config: ReturnType<typeof current>) => {
    config.workflow!.stages.orphan = { ...config.workflow!.stages.done };
  }],
  ['role', 'stages.implementation.owner.roles[0]', (config: ReturnType<typeof current>) => {
    config.workflow!.stages.implementation.owner = { roles: ['missing'] };
  }],
  ['destination', 'stages.review.transitions[0].to', (config: ReturnType<typeof current>) => {
    config.workflow!.stages.review.transitions[0].to = 'missing';
  }],
  ['criterion', 'stages.ci.criteria[0]', (config: ReturnType<typeof current>) => {
    config.workflow!.stages.ci.criteria = ['MISSING'];
  }],
  ['prerequisite', 'stages.review.requires[1]', (config: ReturnType<typeof current>) => {
    config.workflow!.stages.review.requires!.push('MISSING');
  }],
  ['initial', 'initial', (config: ReturnType<typeof current>) => { config.workflow!.initial = 'missing'; }],
  ['decision', 'stages.review.owner.decision', (config: ReturnType<typeof current>) => {
    config.workflow!.stages.review.owner = { decision: 'missing' };
  }],
] as const)('rejects invalid %s with path, problem and correction', (_name, suffix, change) => {
  const config = current();
  change(config);
  try {
    parseConfig(config);
    expect.fail('Invalid model accepted');
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError);
    const problem = (error as ConfigValidationError).problems[0];
    expect(problem.path).toBe(`$.workflow.${suffix}`);
    expect(problem.problem).toMatch(/Unknown|Missing|Unreachable/);
    expect(problem.expected).toMatch(/Name|Add/);
    expect(problem.example).toBeDefined();
  }
});

it('reports missing criteria and decision policies even without readiness', () => {
  for (const owner of [{ roles: ['implementer'] }, { decision: 'review' }]) {
    const config = current();
    delete config.githubReadiness;
    config.workflow!.stages.implementation.owner = owner;
    expect(() => parseConfig(config)).toThrow(/expected: Name a configured/);
  }
});


it('rejects an empty stage registry through shared schema diagnostics', () => {
  const config = current();
  config.workflow!.stages = {};
  expect(() => parseConfig(config)).toThrow('At least one workflow stage is required');
});

it('rejects missing and ambiguous delivery paths without selecting the first stage', () => {
  const config = current(), stages = config.workflow!.stages;
  stages.done.terminal = false;
  expect(() => parseConfig(config)).toThrow('Missing terminal workflow stage');
  expect(observedWorkflowStage(readWorkflow(config, config), () => true, true)).toBeUndefined();
  expect(observedWorkflowStage(readWorkflow(config, config), () => true)).toBeUndefined();
  stages.done.terminal = true;
  stages.ci.terminal = true;
  expect(() => parseConfig(config)).toThrow('Ambiguous terminal workflow stage: ci, done');
  stages.ci.terminal = false;
  expect(() => parseConfig({ ...config, workflow: { initial: 'done', stages: { done: stages.done } } }))
    .toThrow('Missing workflow delivery route');
  stages.ci.transitions.push({ to: 'done', when: 'Ambiguous delivery shortcut' });
  expect(deliveryStageRoles(readWorkflow(config, config)!)).toEqual([]);
  expect(() => parseConfig(config)).toThrow('Ambiguous workflow delivery route: ci, delivery');
  stages.ci.transitions.pop();
  stages.delivery.owner = { decision: 'review' };
  expect(() => parseConfig(config)).toThrow('Delivery route requires one explicit role owner');
  stages.delivery.owner = { roles: ['coordinator', 'supervisor'] };
  expect(() => parseConfig(config)).toThrow('Delivery route requires one explicit role owner');
});

it('requires explicit operation authority for the configured delivery actor regardless of coordinator naming', () => {
  const config = current();
  config.roles.coordinator.permissions = ['github.update', 'task.assign'];
  expect(() => parseConfig(config)).toThrow('Workflow delivery role coordinator lacks delivery.execute');
  config.roles.shipper = { ...config.roles.coordinator, permissions: ['delivery.execute'] };
  config.topology.actors = { ...config.topology.actors, shipper: { placement: 'standalone' } };
  config.workflow!.stages.delivery.owner = { roles: ['shipper'] };
  expect(() => parseConfig(config)).toThrow('Workflow delivery role shipper lacks github.update');
  config.roles.shipper.permissions.push('github.update');
  const validated = parseConfig(config), model = readWorkflow(validated, validated)!;
  expect(deliveryStageRoles(model)).toEqual(['shipper']);
  expect(observedWorkflowStage(model, () => true)).toBe('delivery');
  expect(config.roles.coordinator.permissions).toEqual(['github.update', 'task.assign']);
});

it('refuses the removed coordinator owner shorthand rather than granting implicit routing', () => {
  const config = current(), workflow = config.workflow!;
  expect(() => parseConfig({ ...config, workflow: { ...workflow, stages: { ...workflow.stages,
    delivery: { ...workflow.stages.delivery, owner: { coordinator: true } },
  } } })).toThrow();
});

it('requires explicit assignment authority for configured pre-assignment actors', () => {
  const config = current();
  config.workflow!.entry = { roles: ['supervisor'], method: 'Approved scope reaches the configured planning actor' };
  expect(() => parseConfig(config)).toThrow('Workflow entry role supervisor lacks task.assign');
  config.roles.planner = { ...config.roles.supervisor, permissions: ['github.update', 'task.assign'] };
  config.topology.actors = { ...config.topology.actors, planner: { placement: 'standalone' } };
  config.workflow!.entry.roles = ['planner'];
  expect(parseConfig(config).workflow!.entry!.roles).toEqual(['planner']);
  config.roles.planner.permissions = ['task.assign'];
  expect(() => parseConfig(config)).toThrow('Workflow entry role planner lacks github.update');
});
