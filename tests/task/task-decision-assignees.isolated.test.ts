import { assign, configured, review, run, verbState, data } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import * as pr from '../../src/pr/pr-observation.js';
import * as tasks from '../../src/task/task-status.js';
import { taskCandidate } from '../../src/task/task-candidate.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import * as workflowModel from '../../src/config/workflow.js';
import { renderTask } from '../../src/task/render-task-status.js';

it.each([false, true])('shows active aliases until a decision is published (workflow: %s)', workflow => {
  configured(); assign();
  const project = verbState.f.config;
  if (workflow) {
    project.workflow = readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml').workflow;
    project.workflow!.stages.implementation.criteria = ['SCOPE'];
    project.workflow!.stages.ci.criteria = [];
    project.workflow!.stages.review.requires = ['SCOPE'];
    project.workflow!.stages.delivery.requires = ['SCOPE', 'REVIEW'];
  }
  const settings = pr.readinessForIssue({ ...project.githubReadiness!, workflow: workflowModel.readWorkflow(verbState.f.config, project) }, 8);
  const current = () => taskCandidate(settings, tasks.projectTaskStatus(settings, 8), verbState.f.config);
  const text = () => renderTask(current(), { project: 'example', config: 'fixture' });
  expect(text()).toContain('decision_assignees: reviewer-8');
  expect(current().next).toContain('awaiting reviewer-8 decision');
  review();
  expect(current().next).toContain('acceptance');
  expect(current().next).not.toContain('awaiting reviewer-8');
  run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
  expect(text()).not.toContain('decision_assignees:');
  expect(current().next).toContain('Assign/record review');
  assign('reviewer', 'replacement');
  const state = verbState.f.state();
  state.decisionAssignments.push({ ...state.decisionAssignments.at(-1)!, id: 'old-cycle', owner: 'reviewer-8-c2', workCycle: 2 });
  verbState.f.setState(state);
  expect(text()).toContain('decision_assignees: reviewer-8-2');
  expect(text()).not.toContain('reviewer-8-c2');
  expect(current().next).toContain('awaiting reviewer-8-2 decision');
});

it('waits for an assigned decision when the configured first outcome precedes a result', () => {
  const settings = configured(false); assign();
  settings.taskDefaults!.outcomes.reverse();
  settings.taskDefaults!.outcomes = settings.taskDefaults!.outcomes.filter(row => row.source !== 'decision');
  const contract = pr.readinessForIssue(settings, 8);
  const status = taskCandidate(contract, tasks.projectTaskStatus(contract, 8), verbState.f.config);
  expect(status.next).toBe('awaiting reviewer-8 decision');
});
