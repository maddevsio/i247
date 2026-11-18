import { run, verbState, data, configured, assign, review, decide } from '../fixtures/task-verb-fixture.js';
import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readinessForIssue, observePr } from '../../src/pr/pr-observation.js';
import { prStatus, readinessMarkdown } from '../../src/pr/pr-status.js';
import { readTrackedConfig } from '../../src/config/tracked-config.js';
import { readWorkflow } from '../../src/config/workflow.js';

it('publishes during pending CI and requires current green CI for independent review', () => {
  const settings = configured(false);
  const project = verbState.f.config;
  project.workflow = readTrackedConfig('i247.yaml').workflow;
  project.workflow!.stages.implementation.criteria = ['SCOPE'];
  project.workflow!.stages.ci.criteria = ['CI'];
  settings.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Run CI', requiredForDelivery: true });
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
