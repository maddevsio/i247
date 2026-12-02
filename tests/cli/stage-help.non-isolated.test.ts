import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/config/config.js';
import { observedWorkflowStage, readWorkflow } from '../../src/config/workflow.js';
import { stageCommands } from '../../src/cli/stage-help.js';

it.each([
  ['tests/fixtures/configuration/legacy-bootstrap.yaml', 'example', 'implementer', 'reviewer', 'coordinator', 'implementation', 'review', 'delivery'],
  ['tests/fixtures/workflow-no-acceptor.yaml', 'compact', 'builder', 'inspector', 'lead', 'build', 'inspect', 'ship'],
])('derives focused verbs from %s evidence and ownership', (file, _project, implementer, reviewer, coordinator, implementation, review, delivery) => {
  const config = parseConfig(parse(readFileSync(file, 'utf8')), dirname(resolve(file)));
  const model = readWorkflow(config, config)!;
  const commands = (role: string, stage: string | undefined) => stageCommands(config, role, model, stage).map(row => row.command);
  expect(observedWorkflowStage(model, () => false)).toBe(implementation);
  const build = commands(implementer, implementation);
  expect(build).toContain('i247 task-start');
  expect(build).toContain('i247 task-impl');
  expect(build.length).toBeLessThanOrEqual(4);
  expect(build).not.toContain('i247 decide');
  expect(observedWorkflowStage(model, row => row.source === 'result' || row.source === 'ci')).toBe(review);
  expect(commands(reviewer, review)).toEqual(['i247 pr-status', 'i247 decide']);
  if (model.stages.ci) {
    expect(commands(implementer, 'ci')).toEqual(['i247 pr-status', 'i247 ci-status']);
    model.stages.ci.owner = { roles: [coordinator] };
    model.stages.ci.roles = [coordinator];
    expect(commands(coordinator, 'ci')).toEqual(['i247 pr-status', 'i247 ci-status']);
  }
  expect(commands(coordinator, delivery)).toEqual(['i247 pr-status', 'i247 deliver']);
  expect(commands(implementer, review)).toEqual([]);
  expect(commands(reviewer, undefined)).toEqual([]);
  expect(commands(implementer, 'missing')).toEqual([]);
  expect(commands(coordinator, 'done')).toContain('i247 task-status');
  delete model.stages[delivery].output;
  delete model.stages.done.output;
  expect(stageCommands(config, coordinator, model, delivery).map(row => row.description)).toContain(delivery);
  expect(stageCommands(config, coordinator, model, 'done').map(row => row.description)).toContain('done');
  for (const row of stageCommands(config, reviewer, model, review)) {
    expect(row.description).toContain(model.stages[review].criteria[0].meaning);
  }
  // Reordering and renaming stages cannot change the command selection.
  model.stages.renamed = model.stages[review];
  expect(commands(reviewer, 'renamed')).toEqual(commands(reviewer, review));
});
