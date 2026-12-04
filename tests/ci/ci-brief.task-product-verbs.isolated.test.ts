import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterIssueFactsSaved, assign, checked, configured, data, decide, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import * as ciBrief from '../../src/ci/ci-brief.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import * as ownerPrStatus from '../../src/pr/pr-status.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';
import * as ownerTaskVerbs from '../../src/task/task-verbs.js';



it('delivers with configured verbs only after both independent product acceptors accept', () => {
  const settings = configured(false);
  settings.taskDefaults!.outcomes.push({ id: 'TASK-CHECK', meaning: 'Exact candidate CI', source: 'ci', next: 'Observe checks', requiredForDelivery: true });
  const readiness = ownerPrStatus.prStatus(readinessForIssue(settings, 8), observePr(readinessForIssue(settings, 8), 17), data.nativeCiEvidence());
  expect(readiness.rows.find(row => row.id === 'TASK-CHECK')).toMatchObject({ verdict: 'passed', status: '✅ passed — native CI, configured workflow: success' });
  expect(readiness.rows.find(row => row.id === 'SCOPE')!.status).toBe('❔ unknown — independent decision required');
  for (const id of ['REVIEW', 'ACCEPTANCE']) expect(readiness.rows.find(row => row.id === id)!.status).toBe('❔ unknown — configured independent decisions missing');
  expect(readiness.blockers.some(blocker => blocker.criterion.startsWith('TASK-CHECK:'))).toBe(false);
  verbState.f.native.issues.get(8)!.blocking.nodes = [verbState.f.native.issues.get(11)!];
  verbState.f.native.issues.get(11)!.blockedBy.nodes = [verbState.f.native.issues.get(8)!];
  const dependent = verbState.f.issues.get(11)!; dependent.body = data.header('#8'); dependent.labels = [{ name: 'waiting' }];
  run('task-start'); run('task-impl', { pr: 17, summary: 'Verified candidate' });
  assign(); decide('reviewer', 'approve', 'Independent review');
  expect(verbState.comments[0].body).toContain(`Inspection: APPROVE @ ${data.candidateSha}`);
  assign('acceptor'); assign('business');
  verbState.f.pull.draft = false;
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ACCEPTANCE');
  expect(dependent.labels).toEqual([{ name: 'waiting' }]);
  decide();
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ACCEPTANCE');
  decide('business', 'reject');
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('ACCEPTANCE');
  verbState.f.ciSpy.mockClear();
  const brief = vi.spyOn(ciBrief, 'ciActionableBrief');
  const result = decide('business');
  expect(brief).toHaveBeenCalledTimes(1);
  brief.mockRestore();
  expect(verbState.f.ciSpy).toHaveBeenCalledTimes(1);
  expect(result.next).toBe('Delivery ready');
  expect(decide('business').requestId).toBe(result.requestId);
  expect(verbState.comments.at(-1)!.body).toContain(`Product: ACCEPT @ ${data.candidateSha}`);
  const status = ownerTaskStatus.projectTaskStatus(readinessForIssue(settings, 8), 8);
  expect(status.decisions.at(-1)!.decision?.verdict).toBe('passed');
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true, promoted: [11] });
  expect(dependent.labels).toEqual([{ name: 'ready' }]);
});



it('validates product evidence, optional human handoff and reserved human publication', () => {
  const settings = configured(); assign(); review(); verbState.comments = []; assign('acceptor');
  for (const notes of ['Missing headings', '## Checked\n\n## Other\nSomething', '## Checked\n\n# Other\nSomething', '## Checked\n\n']) expect(() => decide('acceptor', 'accept', notes)).toThrow('Checked');
  expect(verbState.f.state().decisions).toHaveLength(1);
  expect(() => decide('acceptor', 'approve')).toThrow('verdict');
  settings.decisions!.acceptance.humanHandoff = true;
  expect(() => decide()).toThrow('For a human');
  const notes = checked + '\n## For a human\nRun i247 help; check the advertised CLI commands.';
  decide('acceptor', 'reject', notes);
  expect(verbState.comments[0].body).toContain(notes);
  settings.decisions!.acceptance.kind = 'human';
  expect(() => decide('acceptor', 'accept', notes)).toThrow('reserved');
  settings.decisions!.acceptance.kind = 'agent';
  expect(() => run('review', { pr: 17, verdict: 'accept', notes }, data.actors.acceptor)).toThrow('purpose');
});



it.each([1, 2, 3, 4, 5])('accepts product evidence in subsections beneath a level %i Checked heading', level => {
  configured(); assign(); review(); verbState.comments = []; assign('acceptor');
  const notes = `${'#'.repeat(level)} Checked\r\n\r\n${'#'.repeat(level + 1)} AC-01\r\nRan the exact-head CLI; observed the expected output.\r\n${'#'.repeat(level)} Other\r\nSeparate notes.`;
  decide('acceptor', 'accept', notes);
  expect(verbState.f.state().decisions.at(-1)!.verdict).toBe('passed');
  expect(verbState.comments[0].body).toContain(notes);
});



it('uses configured any policy and rejects a changed head during product comment publication', () => {
  const settings = configured(); settings.decisions!.acceptance.required = 'any';
  assign(); review(); verbState.comments = []; assign('acceptor'); assign('business');
  decide();
  const contract = readinessForIssue(settings, 8);
  expect(ownerPrStatus.prStatus(contract, observePr(contract, 17)).rows.find(r => r.id === 'ACCEPTANCE')!.verdict).toBe('passed');
  afterIssueFactsSaved(state => { if (state.decisions.at(-1)?.role === 'business') verbState.f.pull.head.sha = data.previousSha; });
  expect(() => decide('business')).toThrow(/candidate changed|Confirmed candidate|Publication pending/);
});



it('shares review-alias retry receipts and supports purpose and verdict words beyond review or acceptance', () => {
  const settings = configured(); assign();
  const original = review();
  const progress = vi.fn();
  const alias = ownerTaskVerbs.runTaskVerb(verbState.f.config, data.actors.reviewer, { command: 'decide', projectId: 'example', issue: 8, pr: 17, verdict: 'approve', notes: 'Independent evidence' }, progress);
  expect(progress).toHaveBeenCalledWith('decide: recording decision and observing candidate readiness...\n');
  expect(alias.requestId).toBe(original.requestId);
  expect(verbState.comments).toHaveLength(1);
  verbState.f.config.roles.business.permissions = ['github.decision'];
  settings.decisions!.business = { ...settings.decisions!.acceptance, roles: ['business'], marker: 'Release', verdicts: { positive: 'ready', negative: 'hold' } };
  delete settings.decisions!.acceptance;
  assign('business'); decide('business', 'ready');
  expect(verbState.f.state().decisions.at(-1)!.purpose).toBe('business');
  expect(verbState.comments.at(-1)!.body).toContain(`Release: READY @ ${data.candidateSha}`);
  expect(ownerTaskStatus.projectTaskStatus(readinessForIssue(settings, 8), 8).decisions.at(-1)!.purpose).toBe('business');
});



it('supports legacy acceptance roles and reports unknown after their policy is removed', () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign(); review(); verbState.comments = []; assign('acceptor'); decide();

  expect(verbState.comments[0].body).toContain(`Acceptance: ACCEPT @ ${data.candidateSha}`);
  delete verbState.f.config.githubReadiness!.decisionRoles;
  const contract = readinessForIssue(verbState.f.config.githubReadiness!, 8);
  expect(ownerTaskStatus.projectTaskStatus(contract, 8).decisions.at(-1)!.decision).toBeNull();
  expect(ownerPrStatus.prStatus(contract, observePr(contract, 17)).rows).toContainEqual(asymmetric.objectContaining({ id: 'ACCEPTANCE', verdict: 'unknown' }));
});



it('requires configured decision criteria even when an outcome was marked optional', () => {
  const settings = configured();
  settings.taskDefaults!.outcomes.find(row => row.id === 'ACCEPTANCE')!.requiredForDelivery = false;
  const contract = readinessForIssue(settings, 8);
  const status = ownerPrStatus.prStatus(contract, observePr(contract, 17));
  expect(status.rows.find(row => row.id === 'ACCEPTANCE')!.requiredForDelivery).toBe(true);
  expect(status.blockers.some(blocker => blocker.criterion.includes('ACCEPTANCE'))).toBe(true);
});