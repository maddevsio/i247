import { deliveryStageRoles, observedWorkflowStage, readWorkflow } from '../../src/config/workflow.js';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { ConfigValidationError } from '../../src/config/config-diagnostics.js';
import { readFileSync } from 'node:fs';
import { configuration } from '../fixtures/config-fixture.js';

function current() {
  return parseConfig(parse(readFileSync('config/i247.yaml', 'utf8')), resolve('config'));
}

it.each(['config/i247.yaml', 'examples/factory.yaml'])('validates the current process in %s and resolves existing policy', file => {
  const config = parseConfig(parse(readFileSync(file, 'utf8')), dirname(resolve(file)));
  const project = Object.values(config.projects)[0];
  const model = readWorkflow(config, project)!;
  expect(model.initial).toBe('implementation');
  expect(model.stages.review.roles).toEqual(project.githubReadiness!.decisions!.review.roles);
  expect(model.stages.review.criteria).toEqual([project.githubReadiness!.taskDefaults!.outcomes[2]]);
  expect(model.stages.done.terminal).toBe(true);
  expect(model.stages.delivery.roles).toEqual([config.topology.coordinator]);
  if (file === 'config/i247.yaml') {
    expect(model.stages.acceptance).toBeUndefined();
    expect(project.githubReadiness!.decisions!.acceptance).toBeUndefined();
    expect(project.githubReadiness!.taskDefaults!.outcomes.map(row => row.id)).not.toContain('TASK-ACCEPTANCE');
    expect(model.stages.review.transitions).toContainEqual({ to: 'delivery', when: 'Review approves' });
  } else {
    expect(model.stages.acceptance.transitions).toContainEqual({ to: 'implementation', when: 'Product acceptance rejects' });
  }
});

it('validates an alternative topology without a separate acceptor', () => {
  const file = 'tests/fixtures/workflow-no-acceptor.yaml';
  const config = parseConfig(parse(readFileSync(file, 'utf8')), dirname(resolve(file)));
  const model = readWorkflow(config, config.projects.compact)!;
  expect(observedWorkflowStage(model, () => false)).toBe('build');
  expect(observedWorkflowStage(model, () => true)).toBe('ship');
  expect(observedWorkflowStage(model, () => true, true)).toBe('done');
  expect(observedWorkflowStage(undefined, () => false)).toBeUndefined();
  expect(model.stages.inspect.roles).toEqual(['inspector']);
  expect(model.stages.ship.roles).toEqual(['lead']);
  expect(Object.keys(model.stages)).toEqual(['build', 'inspect', 'ship', 'done']);
});

it('keeps legacy configuration without a workflow and supports stages without readiness', () => {
  const config = configuration();
  expect(readWorkflow(parseConfig(config), config.projects.example)).toBeUndefined();
  const project = config.projects.example;
  delete project.githubReadiness;
  project.workflow = { initial: 'done', stages: { done: {
    owner: { coordinator: true }, entry: ['Assigned'], output: 'Finished', criteria: [], terminal: true, transitions: [],
  } } };
  const model = readWorkflow(parseConfig(config), project)!;
  expect(model.stages.done.criteria).toEqual([]);
  expect(observedWorkflowStage(model, () => true)).toBeUndefined();
});

it('resolves delivery stage roles from the configured workflow without role-name literals', () => {
  const config = current();
  expect(deliveryStageRoles(readWorkflow(config, config.projects.i247)!)).toEqual(['coordinator']);
  const alternative = parseConfig(parse(readFileSync('tests/fixtures/workflow-no-acceptor.yaml', 'utf8')), dirname(resolve('tests/fixtures/workflow-no-acceptor.yaml')));
  expect(deliveryStageRoles(readWorkflow(alternative, alternative.projects.compact)!)).toEqual(['lead']);
});

it('returns no delivery roles for a workflow without a terminal or delivery stage', () => {
  const config = configuration();
  const project = config.projects.example;
  delete project.githubReadiness;
  project.workflow = { initial: 'done', stages: { done: { owner: { coordinator: true }, entry: ['Assigned'], output: 'Finished', criteria: [], terminal: true, transitions: [] } } };
  expect(deliveryStageRoles(readWorkflow(parseConfig(config), project)!)).toEqual([]);
  project.workflow = { initial: 'work', stages: { work: { owner: { coordinator: true }, entry: ['Assigned'], output: 'Worked', criteria: [], terminal: false, transitions: [] } } };
  expect(deliveryStageRoles(readWorkflow(parseConfig(config), project)!)).toEqual([]);
});

it.each([
  ['unreachable', 'stages.orphan', (config: ReturnType<typeof current>) => {
    config.projects.i247.workflow!.stages.orphan = { ...config.projects.i247.workflow!.stages.done };
  }],
  ['role', 'stages.implementation.owner.roles[0]', (config: ReturnType<typeof current>) => {
    config.projects.i247.workflow!.stages.implementation.owner = { roles: ['missing'] };
  }],
  ['destination', 'stages.review.transitions[0].to', (config: ReturnType<typeof current>) => {
    config.projects.i247.workflow!.stages.review.transitions[0].to = 'missing';
  }],
  ['criterion', 'stages.ci.criteria[0]', (config: ReturnType<typeof current>) => {
    config.projects.i247.workflow!.stages.ci.criteria = ['MISSING'];
  }],
  ['initial', 'initial', (config: ReturnType<typeof current>) => { config.projects.i247.workflow!.initial = 'missing'; }],
  ['decision', 'stages.review.owner.decision', (config: ReturnType<typeof current>) => {
    config.projects.i247.workflow!.stages.review.owner = { decision: 'missing' };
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
    expect(problem.path).toBe(`projects.i247.workflow.${suffix}`);
    expect(problem.problem).toMatch(/Unknown|Missing|Unreachable/);
    expect(problem.expected).toMatch(/Name|Add/);
    expect(problem.example).toBeDefined();
  }
});

it('reports missing criteria and decision policies even without readiness', () => {
  for (const owner of [{ roles: ['implementer'] }, { decision: 'review' }]) {
    const config = current();
    delete config.projects.i247.githubReadiness;
    config.projects.i247.workflow!.stages.implementation.owner = owner;
    expect(() => parseConfig(config)).toThrow(/expected: Name a configured/);
  }
});


it('rejects an empty stage registry through shared schema diagnostics', () => {
  const config = current();
  config.projects.i247.workflow!.stages = {};
  expect(() => parseConfig(config)).toThrow('At least one workflow stage is required');
});
