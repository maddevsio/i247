import { GithubTransient } from '../../src/github/process.js';
import { run, verbState, data, mergeCalls } from '../fixtures/task-verb-fixture.js';
import { prStatus } from '../../src/pr/readiness.js';
import { observePr } from '../../src/pr/observation.js';
import { renderTask } from '../../src/task/render-task-status.js';
import { readinessForIssue } from '../../src/pr/observation.js';
import * as fs from 'node:fs';
import { parse } from 'yaml';
import { parseConfig } from '../../src/config/config.js';

function alternative() {
  const f = verbState.f;
  const alternative = parseConfig(parse(fs.readFileSync('tests/fixtures/workflow-no-acceptor.yaml', 'utf8')));
  const project = alternative;
  const settings = f.config.githubReadiness!;
  Object.assign(settings, { decisions: project.githubReadiness!.decisions, taskDefaults: project.githubReadiness!.taskDefaults });
  f.config.workflow = project.workflow;
  Object.assign(f.config.roles, alternative.roles);
  f.config.topology = alternative.topology;
  const state = f.state();
  state.assignment!.role = 'builder';
  state.assignment!.scope = settings.taskDefaults!.outcomes.map(row => row.id);
  f.setState(state);
  return { f, project: f.config, builder: { role: 'builder', sessionId: data.actors.implementer.sessionId }, lead: { role: 'lead', sessionId: 'lead' } };
}


import { expect, it, vi } from 'vitest';
import * as carryover from '../../src/config/decision-carryover.js';
import * as workflowApi from '../../src/config/workflow.js';
import { projectTaskStatus } from '../../src/task/status.js';
import { taskCandidate } from '../../src/task/candidate.js';
import * as decisions from '../../src/publication/decisions.js';

vi.mock('node:child_process', () => import('../fixtures/task-verb/process-mock.js'));

it.each(['normal', 'retry'])('runs the alternative installation through verified delivery (%s)', mode => {
  const { f, builder, lead } = alternative();
  expect(() => run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead)).toThrow('task-impl required');
  run('task-start', {}, builder);
  run('task-impl', { pr: 17, summary: 'Alternative candidate' }, builder);
  expect(f.state().progress!.next).toBe('Follow workflow: inspect (inspector): Result and CI pass');
  f.checks[0].status = 'in_progress';
  expect(() => run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead)).toThrow('green CI');
  f.checks[0].status = 'completed';
  run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead);
  run('decide', { pr: 17, verdict: 'approve', notes: 'Inspected the alternative candidate' }, { role: 'inspector', sessionId: 'inspector' });
  const settings = readinessForIssue({ ...f.config.githubReadiness!, installation: f.config, workflow: workflowApi.readWorkflow(f.config, f.config) }, 8);
  expect(taskCandidate(settings, projectTaskStatus(settings, 8), f.config).next).toContain('deliver this exact candidate');
  f.pull.draft = false;
  f.config.policy.taskReadyLabel = 'team:ready';
  f.issues.get(8)!.labels = [{ name: 'Team:Ready' }, { name: 'customer' }];
  if (mode === 'normal') {
    f.config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'team:working', color: 'ededed' } };
    f.issues.get(8)!.labels.push({ name: 'team:working' });
  }
  if (mode === 'retry') {
    f.afterWrite(endpoint => {
      if (endpoint.endsWith('/labels/Team%3AReady')) throw new GithubTransient('cleanup interrupted');
    });
  }
  const result = run('deliver', { pr: 17 }, lead);
  if (mode === 'retry') {
    expect(result).toMatchObject({ refreshError: { target: 'issue', message: 'Delivered issue label removal could not be verified' } });
    expect(f.state().delivery).toMatchObject({ sha: data.candidateSha });
    expect(f.issues.get(8)!.state).toBe('closed');
    f.afterWrite();
    run('deliver', { pr: 17 }, lead);
  }
  expect(f.issues.get(8)!.labels).toEqual([{ name: 'customer' }]);
  expect(mergeCalls().filter(call => call[1]?.[1] === 'merge')).toHaveLength(1);
  expect(f.pull.merged).toBe(true);
  expect(f.issues.get(8)!.state).toBe('closed');
  expect(f.state().delivery).toMatchObject({ sha: data.candidateSha });
  expect(taskCandidate(settings, projectTaskStatus(settings, 8), f.config).stage).toBe('done');
  expect(prStatus(settings, observePr(settings, 17)).stage).toBe('done');
  f.issues.get(8)!.state = 'open';
  expect(() => run('deliver', { pr: 17 }, lead)).toThrow('Issue was reopened');
  expect(f.issues.get(8)!.state).toBe('open');
});

it('projects an approved stale-base candidate onto the delivery stage (AC-01)', () => {
  const candidate = staleBaseCandidate(true);
  expect(candidate.stage).toBe('ship');
  expect(candidate.next).toBe('lead: run guarded deliver (refreshes base CI)');
});

it('keeps the guarded-delivery hint when a stale base is not the only remaining gap', () => {
  expect(staleBaseCandidate(false).next).toBe('Guarded deliver obtains current-base CI only for its selected candidate; retain task-impl, review and acceptance');
});

function staleBaseCandidate(reviewed: boolean) {
  const { f, builder, lead } = alternative();
  run('task-start', {}, builder);
  run('task-impl', { pr: 17, summary: 'Stale-base head' }, builder);
  if (reviewed) {
    run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead);
    run('decide', { pr: 17, verdict: 'approve', notes: 'Reviewed the head' }, { role: 'inspector', sessionId: 'inspector' });
  }
  f.ciSpy.mockReturnValue({ ...data.nativeCiEvidence(), status: 'stale', reason: 'merge_result_base_stale' });
  const settings = readinessForIssue({ ...f.config.githubReadiness!, installation: f.config, workflow: workflowApi.readWorkflow(f.config, f.config) }, 8);
  settings.delivery = { ...settings.delivery, freshness: 'merge-result' };
  return taskCandidate(settings, projectTaskStatus(settings, 8), f.config);
}

it('uses edges rather than registry order for decisions and ignores return edges', () => {
  const { f, project, builder, lead } = alternative();
  const settings = project.githubReadiness!;
  settings.decisions!.final = { ...settings.decisions!.review, roles: ['acceptor'], criterion: 'FINAL' };
  settings.decisions = { final: settings.decisions!.final, review: settings.decisions!.review };
  settings.taskDefaults!.outcomes.push({ id: 'FINAL', source: 'decision', meaning: 'Final', next: 'Final decision', requiredForDelivery: true });
  const workflow = project.workflow!;
  workflow.stages.final = { ...workflow.stages.inspect, owner: { decision: 'final' }, transitions: [{ to: 'ship', when: 'Passed' }] };
  workflow.stages.inspect.transitions[1].to = 'final';
  workflow.stages = Object.fromEntries(Object.entries(workflow.stages).reverse());
  const model = workflowApi.readWorkflow(f.config, project)!;
  expect(workflowApi.workflowStages(model).map(stage => stage.id)).toEqual(['build', 'inspect', 'final', 'ship', 'done']);
  const contract = readinessForIssue({ ...settings, installation: f.config, workflow: model }, 8);
  expect(decisions.earlierDecisionScopes(contract, 'final')).toEqual([{ purpose: 'review', scope: 'TASK-REVIEW' }]);
  expect(decisions.earlierDecisionScopes(contract, 'review')).toEqual([]);
  run('task-impl', { pr: 17, summary: 'Ordered candidate' }, builder);
  expect(() => run('task-assign', { targetRole: 'acceptor', targetSession: 'final' }, lead)).toThrow('Earlier decision review');
  const candidate = () => taskCandidate(contract, projectTaskStatus(contract, 8), f.config);
  expect(candidate().next).toContain('review (inspector)');
  expect(candidate().next).not.toContain('final (');
  run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead);
  run('decide', { pr: 17, verdict: 'approve', notes: 'Reviewed' }, { role: 'inspector', sessionId: 'inspector' });
  expect(candidate().next).toContain('final (acceptor)');
  run('task-assign', { targetRole: 'acceptor', targetSession: 'final' }, lead);
});

it('refuses primary assignment to a role outside the initial stage', () => {
  const { f, lead } = alternative();
  run('task-release', { targetRole: 'builder' }, lead);
  expect(() => run('task-assign', { targetRole: 'implementer', targetSession: 'other' }, lead)).toThrow('initial workflow stage');
  expect(f.state().assignment!.active).toBe(false);
  expect(run('task-assign', { targetRole: 'builder', targetSession: 'builder-two' }, lead)).toHaveProperty('alias');
  f.config.workflow!.stages.build.owner = { roles: ['implementer'] };
  expect(() => run('task-assign', { targetRole: 'builder', targetSession: 'builder-two' }, lead)).toThrow('initial workflow stage');
});

it('refuses missing result evidence and absent decision stages, and admits decisions before CI', () => {
  const { f, project, builder } = alternative();
  const model = workflowApi.readWorkflow(f.config, project)!;
  const settings = readinessForIssue({ ...project.githubReadiness!, installation: f.config, workflow: model }, 8);
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'review', data.candidateSha)).toThrow('TASK-IMPL');
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'unknown', data.candidateSha)).toThrow('no configured workflow stage');
  model.stages.inspect.requires = model.stages.build.criteria.filter(row => row.source === 'ci');
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'review', data.candidateSha)).toThrow('green CI');
  model.stages.inspect.requires = [];
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'review', data.candidateSha)).not.toThrow();
  model.stages.inspect.requires = model.stages.inspect.criteria;
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'review', data.candidateSha)).toThrow('Earlier decision review');
  run('task-impl', { pr: 17, summary: 'Candidate' }, builder);
  const state = f.state();
  state.progress!.outcomes![0].verdict = 'failed';
  settings.workflow = workflowApi.readWorkflow(f.config, project);
  expect(() => decisions.requireEarlierDecisions(settings, state, 'review', data.candidateSha)).toThrow('TASK-IMPL');
});

it('retains only proven base-merge result evidence for workflow admission', () => {
  const { f, project, builder } = alternative();
  run('task-impl', { pr: 17, summary: 'Candidate' }, builder);
  const settings = readinessForIssue({ ...project.githubReadiness!, installation: f.config, workflow: workflowApi.readWorkflow(f.config, project) }, 8);
  const proof = vi.spyOn(carryover, 'decisionCarryover').mockReturnValue({ carry: true, reason: 'proven' });
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'review', data.previousSha, data.candidateSha)).not.toThrow();
  expect(proof).toHaveBeenCalledWith({ approved: data.candidateSha, head: data.previousSha, base: data.candidateSha, root: undefined });
  proof.mockReturnValue({ carry: false, reason: 'unproven', recheck: 'Recheck' });
  expect(() => decisions.requireEarlierDecisions(settings, f.state(), 'review', data.previousSha, data.candidateSha)).toThrow('TASK-IMPL');
});

it('allows the configured independent decision before CI and hints CI afterwards', () => {
  const { f, project, builder, lead } = alternative();
  const workflow = project.workflow!;
  workflow.stages.build.criteria = ['TASK-IMPL'];
  workflow.stages.inspect.transitions[1].to = 'verify';
  workflow.stages.verify = { ...workflow.stages.build, criteria: ['TASK-CHECK'], transitions: [{ to: 'ship', when: 'CI green' }] };
  const settings = readinessForIssue({ ...project.githubReadiness!, installation: f.config, workflow: workflowApi.readWorkflow(f.config, project) }, 8);
  const candidate = () => taskCandidate(settings, projectTaskStatus(settings, 8), f.config);
  expect(candidate().progress).toBeNull();
  f.checks[0].status = 'in_progress';
  run('task-impl', { pr: 17, summary: 'Pre-CI inspection' }, builder);
  expect(candidate().next).toContain('review (inspector)');
  expect(candidate().stage).toBe('inspect');
  expect(renderTask(candidate(), { project: 'example', config: 'fixture' })).toContain('stage: inspect');
  expect(prStatus(settings, observePr(settings, 17)).stage).toBe('inspect');
  expect(prStatus(settings, observePr(settings, 17)).blockers[0].criterion).toContain('TASK-REVIEW');
  run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead);
  run('decide', { pr: 17, verdict: 'approve', notes: 'Inspected before CI' }, { role: 'inspector', sessionId: 'inspector' });
  expect(candidate().next).toContain('Obtain green CI');
  expect(candidate().stage).toBe('verify');
  f.checks[0].status = 'completed';
  expect(candidate().stage).toBe('ship');
});

it.each(['failed', 'missing'] as const)('keeps hints and admission on the first incomplete result: %s', verdict => {
  const { f, project, builder, lead } = alternative();
  run('task-impl', { pr: 17, summary: 'Candidate with incomplete result' }, builder);
  const state = f.state();
  if (verdict === 'missing') state.progress!.outcomes = [];
  else state.progress!.outcomes![0].verdict = 'failed';
  f.setState(state);
  const settings = readinessForIssue({ ...project.githubReadiness!, installation: f.config, workflow: workflowApi.readWorkflow(f.config, project) }, 8);
  const candidate = taskCandidate(settings, projectTaskStatus(settings, 8), f.config);
  expect(candidate.ci!.status).toBe('success');
  expect(candidate.next).toBe('builder: Publish result');
  expect(candidate.next).not.toContain('Assign/record review');
  expect(() => run('task-assign', { targetRole: 'inspector', targetSession: 'inspector' }, lead)).toThrow('TASK-IMPL');
});
