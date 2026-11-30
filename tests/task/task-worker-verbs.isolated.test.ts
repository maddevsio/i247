import { run, verbState, data, configured, assign, review, decide } from '../fixtures/task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readinessForIssue, observePr } from '../../src/pr/pr-observation.js';
import { prStatus, readinessMarkdown } from '../../src/pr/pr-status.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { readWorkflow } from '../../src/config/workflow.js';
import { projectTaskStatus } from '../../src/task/task-status.js';
import { taskCandidate } from '../../src/task/task-candidate.js';
import * as carryover from '../../src/config/decision-carryover.js';
import { requireEarlierDecisions } from '../../src/publication/decisions.js';

function workflowFixture() {
  const settings = configured(false), project = verbState.f.config;
  project.workflow = readTrackedConfig('tests/fixtures/configuration/legacy-i247.yaml').workflow;
  project.workflow!.stages.implementation.criteria = ['SCOPE'];
  project.workflow!.stages.ci.criteria = ['CI'];
  project.workflow!.stages.review.requires = ['SCOPE'];
  project.workflow!.stages.delivery.requires = ['SCOPE', 'CI', 'REVIEW'];
  settings.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
  return { settings, project };
}

function candidateStatus({ settings, project }: ReturnType<typeof workflowFixture>) {
  const config = readinessForIssue({ ...settings, workflow: readWorkflow(project, project) }, 8);
  return taskCandidate(config, projectTaskStatus(config, 8), project);
}

function setReviewRequirements(project: ReturnType<typeof workflowFixture>['project'], parallel: boolean) {
  project.workflow!.stages.review.requires = parallel ? ['SCOPE'] : ['SCOPE', 'CI'];
}

it('requires a published current-cycle result before parallel review', () => {
  const { settings, project } = workflowFixture();
  run('task-impl', { pr: 17, summary: 'Locally checked' });
  const config = readinessForIssue({ ...settings, workflow: readWorkflow(project, project) }, 8);
  const state = verbState.f.state();
  const check = () => requireEarlierDecisions(config, state, 'review', data.candidateSha);
  expect(check).not.toThrow();
  const receipt = state.requests.find(row => row.id === state.progress!.operationId)!;
  receipt.publication!.status = 'pending';
  expect(check).toThrow('Current task-impl required');
  receipt.publication!.status = 'published';
  receipt.publication!.error = 'publication failed';
  expect(check).toThrow('Current task-impl required');
  receipt.publication!.error = null;
  receipt.publication!.sha = data.previousSha;
  expect(check).toThrow('Current task-impl required');
  receipt.publication!.sha = data.candidateSha;
  receipt.publication!.workCycle++;
  expect(check).toThrow('Current task-impl required');
  receipt.publication!.workCycle--;
  state.progress!.sha = data.previousSha;
  expect(check).toThrow('Current task-impl required');
  state.progress!.sha = data.candidateSha;
  state.progress!.requirementsHash = 'b'.repeat(64);
  expect(check).toThrow('Current task-impl required');
  state.progress = null;
  expect(check).toThrow('Current task-impl required');
});

it('enforces another configured decision outcome when declared as a review prerequisite', () => {
  const { settings, project } = workflowFixture();
  project.workflow!.stages.review.requires = ['SCOPE', 'ACCEPTANCE'];
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  const config = readinessForIssue({ ...settings, workflow: readWorkflow(project, project) }, 8);
  expect(() => requireEarlierDecisions(config, verbState.f.state(), 'review', data.candidateSha)).toThrow('Earlier decision');
  expect(candidateStatus({ settings, project })).toMatchObject({ stage: 'ci', next: expect.not.stringContaining('review (reviewer)') as unknown });
  project.workflow!.stages.review.requires = ['SCOPE', 'CI', 'ACCEPTANCE'];
  settings.delivery = { ...settings.delivery, freshness: 'merge-result' };
  const green = { ...data.nativeCiEvidence(), identity: 'merge-result' as const, pr: '17' };
  verbState.f.ciSpy.mockImplementation((_config, request) => request.allowPreviousBase ? green : { ...green, status: 'stale', reason: 'merge_result_base_stale' });
  expect(candidateStatus({ settings, project }).next).toBe(settings.taskDefaults!.outcomes.find(row => row.id === 'ACCEPTANCE')!.next);
});

it('routes an unmet CI prerequisite even without a CI stage criterion', () => {
  const { settings, project } = workflowFixture();
  project.workflow!.stages.ci.criteria = [];
  project.workflow!.stages.review.requires = ['SCOPE', 'CI'];
  verbState.f.checks[0].status = 'in_progress';
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  expect(candidateStatus({ settings, project }).next).toBe('Run CI');
});

it.each([false, true])('requires an unlisted decision outcome, staged %s', staged => {
  const { settings, project } = workflowFixture();
  settings.taskDefaults!.outcomes.push({ id: 'EXTRA', meaning: 'Extra decision', source: 'decision', next: 'Obtain extra decision', requiredForDelivery: false });
  project.workflow!.stages.review.requires = ['SCOPE', 'EXTRA'];
  if (staged) {
    project.workflow!.stages.extra = { ...project.workflow!.stages.review, owner: { decision: 'acceptance' }, criteria: ['EXTRA'], requires: ['SCOPE'] };
    project.workflow!.stages.ci.transitions[0].to = 'extra';
    project.workflow!.stages.extra.transitions = [{ to: 'review', when: 'Extra decision passes' }];
  }
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  const config = readinessForIssue({ ...settings, workflow: readWorkflow(project, project) }, 8);
  expect(() => requireEarlierDecisions(config, verbState.f.state(), 'review', data.candidateSha)).toThrow('Earlier decision');
});

it('publishes during pending CI and requires current green CI for independent review', () => {
  const { settings, project } = workflowFixture();
  delete project.workflow!.stages.review.requires;
  const check = verbState.f.checks[0];
  check.status = 'in_progress';
  run('task-impl', { pr: 17, summary: 'Local gate passed' });
  const owned = verbState.f.state().progress;
  expect(owned).toMatchObject({ sha: data.candidateSha, evidence: [verbState.f.pull.html_url] });
  expect(() => assign()).toThrow(`Workflow entry requires green CI for ${data.candidateSha}`);
  check.status = 'completed';
  assign();
  check.status = 'in_progress';
  expect(() => review()).toThrow(`Workflow entry requires green CI for ${data.candidateSha}`);
  check.status = 'completed';
  review();
  expect(verbState.f.state().progress).toEqual(owned);
  expect(verbState.f.state().decisions.at(-1)).toMatchObject({ sha: data.candidateSha, verdict: 'passed' });
  const readiness = readinessForIssue({ ...settings, workflow: readWorkflow(project, project) }, 8);
  verbState.f.pull.head.sha = data.previousSha;
  expect(() => review()).toThrow('head changed since the original request');
  expect(readinessMarkdown(prStatus(readiness, observePr(readiness, 17)))).toContain('- [ ] Independent review passed');
});

it.each(['sequential', 'rollback'])('routes to admitted review on retained green after base movement in %s mode', mode => {
  const { settings, project } = workflowFixture();
  settings.delivery = { ...settings.delivery, freshness: 'merge-result' };
  if (mode === 'rollback') project.workflow!.stages.review.requires = ['SCOPE'];
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  if (mode === 'rollback') project.workflow!.stages.review.requires = ['SCOPE', 'CI'];
  else delete project.workflow!.stages.review.requires;
  const green = { ...data.nativeCiEvidence(), identity: 'merge-result' as const, pr: '17' };
  verbState.f.ciSpy.mockImplementation((_config, request) => request.allowPreviousBase ? green : { ...green, status: 'stale', reason: 'merge_result_base_stale' });
  const status = candidateStatus({ settings, project });
  expect(status.ci?.status).toBe('stale');
  expect(status.stage).toBe('review');
  expect(status.phase).not.toContain('ready');
  expect(status.next).toContain('review');
  verbState.f.ciSpy.mockImplementation((_config, request) => request.allowPreviousBase ? green : { ...green, status: 'failure' });
  const failed = candidateStatus({ settings, project });
  expect(failed.stage).toBe('review');
  expect(failed.next).toMatch(/inspect current CI failure.*review/);
  expect(() => assign()).not.toThrow();
});

it('blocks delivery on an extra declared result without a producing stage', () => {
  const { settings, project } = workflowFixture();
  settings.taskDefaults!.outcomes.push({ id: 'SIGNED', meaning: 'Signed result', source: 'result', next: 'Publish signed result', requiredForDelivery: false });
  project.workflow!.stages.delivery.requires!.push('SIGNED');
  delete settings.decisions!.acceptance;
  settings.taskDefaults!.outcomes.find(row => row.id === 'ACCEPTANCE')!.requiredForDelivery = false;
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  assign(); review();
  const status = candidateStatus({ settings, project });
  expect(status.phase).toContain('delivery prerequisite required');
  expect(status.next).toBe('SIGNED: Publish signed result');
  settings.delivery = { ...settings.delivery, freshness: 'merge-result' };
  verbState.f.ciSpy.mockReturnValue({ ...data.nativeCiEvidence(), status: 'stale', reason: 'merge_result_base_stale' });
  expect(candidateStatus({ settings, project }).next).toBe(status.next);
});

it.each([false, true])('shows failure and only eligible review actions in parallel mode %s', parallel => {
  const { settings, project } = workflowFixture();
  setReviewRequirements(project, parallel);
  settings.delivery = { ...settings.delivery, freshness: 'merge-result' };
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  verbState.f.ciSpy.mockReturnValue({ ...data.nativeCiEvidence(), status: 'failure' });
  const status = candidateStatus({ settings, project });
  expect(status.next).toContain(parallel ? 'inspect CI and correct' : 'inspect CI failure');
  expect(status.next.includes('review')).toBe(parallel);
  expect(status.next).not.toContain('dispatch');
});

it('switches review admission by config while preserving in-flight decisions and exact-head evidence', () => {
  const { settings, project } = workflowFixture();
  delete project.workflow!.stages.review.requires;
  verbState.f.checks[0].status = 'in_progress';
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  expect(() => assign()).toThrow('green CI');
  project.workflow!.stages.review.requires = ['SCOPE'];
  assign();
  const candidate = () => candidateStatus({ settings, project });
  expect(candidate().next).toContain('review');
  review('changes');
  const old = structuredClone(verbState.f.state().decisions);
  const oldResult = structuredClone(verbState.f.state().requests.find(row => row.id === verbState.f.state().progress?.operationId));
  expect(candidate().next).toContain('correct the candidate');
  project.workflow!.stages.review.requires = ['SCOPE', 'CI'];
  expect(verbState.f.state().decisions).toEqual(old);
  expect(candidate().next).toContain('correct the candidate');
  expect(() => review()).toThrow('green CI');
  verbState.f.pull.head.sha = data.previousSha;
  expect(candidate().next).toContain('publish task-impl');
  expect(verbState.f.state().decisions).toEqual(old);
  project.workflow!.stages.review.requires = ['SCOPE'];
  run('task-impl', { pr: 17, summary: 'Corrected and locally checked' });
  expect(verbState.f.state().decisions).toEqual(old);
  expect(candidate().decisions.find(row => row.purpose === 'review')?.decision).toBeNull();
  expect(verbState.f.state().requests).toContainEqual(oldResult);
  review();
  expect(verbState.f.state().decisions.at(-1)).toMatchObject({ sha: data.previousSha, verdict: 'passed' });
  expect(verbState.f.state().decisions.slice(0, old.length)).toEqual(old);
});

it('retains a pending-CI approval on switchback without granting delivery', () => {
  const { settings, project } = workflowFixture();
  verbState.f.checks[0].status = 'in_progress';
  run('task-impl', { pr: 17, summary: 'Local quick passed' });
  assign(); review();
  const recorded = structuredClone(verbState.f.state().decisions);
  const status = () => candidateStatus({ settings, project });
  expect(status().next).toBe('Observe exact-candidate CI');
  verbState.f.checks[0].status = 'completed';
  verbState.f.checks[0].conclusion = 'failure';
  expect(status().phase).not.toContain('ready');
  expect(status().next).toContain('inspect CI and correct the candidate');
  verbState.f.checks[0].status = 'in_progress';
  project.workflow!.stages.review.requires = ['SCOPE', 'CI'];
  expect(verbState.f.state().decisions).toEqual(recorded);
  const candidate = status();
  expect(candidate.phase).not.toContain('ready');
  expect(candidate.ci?.status).toBe('pending');
  expect(candidate.decisions.find(row => row.purpose === 'review')?.decision?.verdict).toBe('passed');
  settings.decisions!.review.carryOverOnBaseMerge = false;
  const proof = vi.spyOn(carryover, 'decisionCarryover').mockReturnValue({ carry: true, reason: 'proven' });
  verbState.f.pull.head.sha = data.previousSha;
  run('task-impl', { pr: 17, summary: 'New head locally checked' });
  expect(status().decisions.find(row => row.purpose === 'review')?.decision).toBeNull();
  expect(verbState.f.state().decisions).toEqual(recorded);
  proof.mockRestore();
});

it.each([false, true])('blocks delivery on missing approval, changes and non-green CI in parallel mode %s', parallel => {
  const { settings, project } = workflowFixture();
  setReviewRequirements(project, parallel);
  project.roles.coordinator.permissions = [...new Set([...project.roles.coordinator.permissions, 'delivery.execute' as const])];
  delete settings.decisions!.acceptance;
  settings.taskDefaults!.outcomes.find(row => row.id === 'ACCEPTANCE')!.requiredForDelivery = false;
  verbState.f.pull.draft = false;
  run('task-impl', { pr: 17, summary: 'Locally checked' });
  const deliver = () => run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(deliver).toThrow('Delivery blocked');
  assign(); review('changes');
  expect(deliver).toThrow('Delivery blocked');
  review();
  verbState.f.checks[0].status = 'in_progress';
  expect(deliver).toThrow('Delivery blocked');
  verbState.f.checks[0].status = 'completed';
  verbState.f.checks[0].conclusion = 'failure';
  expect(deliver).toThrow('Delivery blocked');
  expect(verbState.f.pull.merged).toBe(false);
  verbState.f.checks[0].conclusion = 'success';
  expect(deliver()).toMatchObject({ merged: true, closed: true });
});

it('records bounded per-AC implementation evidence and keeps gate outcomes separate', () => {
  const settings = verbState.f.config.githubReadiness!;
  settings.prBody = { summaryLimit: 20, notesLimit: 10 };
  expect(() => run('task-impl', { pr: 17, summary: 'x'.repeat(21) })).toThrow('Summary limit is 20');
  expect(() => run('task-impl', { pr: 17, summary: 'Done', notes: 'x'.repeat(11) })).toThrow('Notes limit is 10');
  expect(() => run('task-impl', { pr: 17, summary: 'Done', acEvidence: [{ id: 'AC-99', status: 'failed', evidence: [], remaining: '' }] })).toThrow('expected task headings: ## Problem / goal, ## In scope, ## Out of scope, ## Acceptance criteria');
  run('task-impl', { pr: 17, summary: 'Done', notes: 'Limited', acEvidence: [] });
  expect(verbState.f.state().progress).toMatchObject({ reason: 'Done', notes: 'Limited', acEvidence: [] });
});

it('renders current AC evidence and clears verification when the candidate changes', () => {
  const state = verbState.f.state();
  const snapshot = '## Acceptance criteria\n- [ ] **AC-01** — One\n- [ ] **AC-02** — Two\n- [ ] **AC-03** — Three\n- [ ] **AC-04** — Four\n';
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(snapshot).digest('hex'), snapshot };
  verbState.f.setState(state, snapshot);
  run('task-impl', { pr: 17, summary: 'Fixed.', acEvidence: [
    { id: 'AC-01', status: 'verified', evidence: ['https://github.com/org/repo/commit/' + data.candidateSha, 'https://github.com/org/repo/issues/1?x=a|b'], remaining: '' },
    { id: 'AC-02', status: 'failed', evidence: [], remaining: 'Owner: <script>|x\ny&z ' + data.candidateSha },
    { id: 'AC-03', status: 'in-progress', evidence: [], remaining: 'Review pending' },
  ] });
  const body = verbState.f.pull.body;
  expect(body.match(/^## /gm)).toHaveLength(4);
  const readiness = verbState.f.issues.get(8)!.body.split('<!-- project-24-7:issue-readiness:start -->')[1].split('<!-- project-24-7:issue-readiness:end -->')[0];
  expect(readiness.match(/^\| AC-/gm)).toHaveLength(4);
  expect(readiness).toContain('🟢 Verified');
  expect(body).not.toContain('## Readiness');
  expect(body).toContain('- AC-01:');
  expect(body).toContain('?x=a%7Cb');
  expect(readiness.split('\n').filter(line => line.startsWith('| ')).every(line => line.split('|').length === 6)).toBe(true);
  expect(readiness).toContain('🔴 Failed');
  expect(readiness).toContain('&lt;script&gt;&#124;x y&amp;z');
  expect(body.replace(/\]\([^)]*\)/g, ']')).not.toMatch(/[a-f0-9]{40}|<!--|Scope:|Publication:/);
  expect(body).toContain(`[${data.candidateSha.slice(0, 7)}](https://github.com/org/repo/commit/${data.candidateSha})`);
  verbState.f.pull.head.sha = data.previousSha;
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  const markdown = readinessMarkdown(prStatus(settings, observePr(settings, 17)));
  expect(markdown).not.toContain('🟢 Verified');
  expect(markdown).toContain('- [ ] Full CI green');
});

it('unticks independent final acceptance when exact-head decisions become stale', () => {
  configured();
  assign(); review(); assign('acceptor'); decide(); assign('business'); decide('business');
  const settings = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  const render = () => readinessMarkdown(prStatus(settings, observePr(settings, 17)));
  expect(render()).toContain('- [x] Independent review passed');
  expect(render()).toContain('- [x] Product acceptance passed');
  verbState.f.pull.head.sha = data.previousSha;
  expect(render()).toContain('- [ ] Independent review passed');
  expect(render()).toContain('- [ ] Product acceptance passed');
});

it('publishes configured Russian AC evidence through task-impl and issue readiness', () => {
  const settings = verbState.f.config.githubReadiness!;
  settings.taskSections = ['Проблема / цель', 'В рамках', 'Вне рамок', 'Критерии готовности'];
  const snapshot = settings.taskSections.map((name, index) => `## ${name}\n${index === 3 ? '- [ ] **AC-01** — Проверка' : 'Описание'}`).join('\n\n');
  const state = verbState.f.state();
  state.requirements = { algorithm: 'sha256', hash: createHash('sha256').update(snapshot).digest('hex'), snapshot };
  verbState.f.setState(state, snapshot);
  const row = { id: 'AC-01', status: 'verified', evidence: ['https://github.com/org/repo/commit/' + data.candidateSha], remaining: '' };
  run('task-impl', { pr: 17, summary: 'Configured headings.', acEvidence: [row] });
  expect(verbState.f.state().progress?.acEvidence).toEqual([row]);
  expect(verbState.f.pull.body).toContain('- AC-01:');
  expect(verbState.f.issues.get(8)!.body).toContain('🟢 Verified');
});
