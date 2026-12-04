import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { afterIssueFactsSaved, assign, data, mergeCalls, review, run, useDocumentedConfig, verbState } from '../fixtures/task-verb-fixture.js';
import { runTaskVerb } from '../../src/task/task-verbs.js';
import * as child from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as ownerTaskCheckout from '../../src/task/task-checkout.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';
import * as ownerVerbRefusal from '../../src/model/verb-refusal.js';
import { sessionBindingKey } from '../../src/config/state/bindings.js';
import { coreStore } from '../../src/config/state/core-store.js';


it.each(['pending', 'published'])('refuses the second writer during the result %s window before any write', status => {
  assign();
  let observed = false;
  const saved = afterIssueFactsSaved(state => {
    if (observed) return;
    const receipt = state.requests.find(r => r.command?.verb === 'task-impl');
    if (receipt?.publication?.status !== status || receipt.command!.finishedAt !== null) return;
    observed = true;
    const before = verbState.f.calls.filter(c => c.patch).length;
    expect(() => review()).toThrow(`wait for worker task-impl ${receipt.id} to finish since`);
    expect(verbState.f.calls.filter(c => c.patch)).toHaveLength(before);
    expect(verbState.comments).toHaveLength(0);
    const settings = { ...verbState.f.config.githubReadiness!, installation: verbState.f.config };
    expect(ownerTaskStatus.projectTaskStatus(settings, 8).commands.find(r => r.requestId === receipt.id)).toMatchObject({ finishedAt: null });
  });
  run('task-impl', { pr: 17, summary: 'Done' });
  expect(observed).toBe(true);
  saved.mockRestore();
  review();
  expect(verbState.comments).toHaveLength(1);
});


it('runs the synthetic issue → assign → start → result → review → deliver route with durable retries', () => {
  verbState.f.config.githubReadiness!.issueStateLabels = { 'in-progress': { name: 'in-progress', color: 'ededed' } };
  verbState.f.config.githubReadiness!.taskDefaults = data.configuration().githubReadiness!.taskDefaults;
  verbState.f.config.githubReadiness!.taskDefaults!.outcomes = verbState.f.config.githubReadiness!.taskDefaults!.outcomes.filter(row => row.source !== 'decision');
  expect(verbState.f.config.githubReadiness!.taskDefaults!.outcomes.map(row => row.source)).toEqual(['result', 'ci', 'review']);
  const state = data.canonicalState(); state.assignment = null; state.binding = null; verbState.f.setState(state);
  const assignment = assign('implementer', data.actors.implementer.sessionId);
  expect(assign('implementer', data.actors.implementer.sessionId).requestId).toBe(assignment.requestId);
  run('task-start'); run('task-start');
  expect(ownerTaskCheckout.bindTaskCheckout).toHaveBeenCalledWith('maddevsio/i247', 8, verbState.f.state().assignment!.id, data.actors.implementer, undefined, undefined);
  const result = run('task-impl', { pr: 17, summary: 'Verified implementation' });
  expect(verbState.f.state().progress?.evidence).toContain('https://github.com/run/42');
  verbState.f.checks[0].conclusion = 'failure';
  expect(run('task-impl', { pr: 17, summary: 'Verified implementation' }).requestId).toBe(result.requestId);
  expect(verbState.f.state().progress?.evidence).toContain('https://github.com/run/42');
  verbState.f.checks[0].conclusion = 'success';
  assign(); assign();
  const decision = review(); review();
  expect(verbState.f.state().decisions).toHaveLength(1);
  expect(verbState.comments).toHaveLength(1);
  expect(verbState.comments[0].body.split('\n')[0]).toBe(`Review: APPROVE @ ${data.candidateSha}`);
  expect(decision).toMatchObject({ alias: 'reviewer-8' });
  expect(decision.requestId).toBe(verbState.f.state().decisions[0].id);
  verbState.f.pull.draft = false;
  verbState.f.issues.get(11)!.body = data.header('—');
  verbState.f.native.issues.get(11)!.blockedBy.nodes = [verbState.f.native.issues.get(8)!];
  verbState.f.native.issues.get(8)!.blocking.nodes = [verbState.f.native.issues.get(11)!];
  verbState.f.issues.get(11)!.labels = [{ name: 'waiting' }];
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true, promoted: [11] });
  expect(verbState.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  expect(verbState.branchExists).toBe(false);
  expect(vi.mocked(child.execFileSync).mock.calls.find(c => c[1]?.[0] === 'pr')![1]).not.toContain('--delete-branch');
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true });
  expect(mergeCalls()).toHaveLength(1);
});


it('hands off reconciled requirements and retries a refused review on the same candidate', () => {
  const result = { pr: 17, summary: 'Verified implementation' };
  run('task-impl', result);
  const issue = verbState.f.issues.get(8)!;
  issue.body += '\nClarification: verify the explicit empty-input outcome.\n';
  run('task-reconcile');
  expect(verbState.f.state().requirements.snapshot).toContain('explicit empty-input outcome');
  run('task-impl', result);
  const state = verbState.f.state();
  const assignment = assign();
  expect(assignment.candidate).toEqual({ pr: 17, sha: data.candidateSha, requirements: state.requirements });
  expect(assign().candidate).toEqual(assignment.candidate);
  expect(() => review('invalid')).toThrow();
  expect(verbState.f.state().decisionAssignments).toEqual([expect.objectContaining({ id: assignment.requestId, sessionId: data.actors.reviewer.sessionId })]);
  expect(verbState.f.state().progress).toEqual(state.progress);
  expect(verbState.comments).toHaveLength(0);
  review();
  expect(verbState.f.state().decisions[0]).toMatchObject({ assignmentId: assignment.requestId, sha: data.candidateSha, requirementsHash: state.requirements.hash });
});

it('retains progress across publication failure and resumes the same command after restart', () => {
  run('task-start');
  verbState.f.hook((endpoint, patch) => { if (patch && endpoint.endsWith('/pulls/17')) throw new Error('Outage'); });
  expect(() => run('task-impl', { pr: 17, summary: 'Done' })).toThrow('Publication pending');
  const interrupted = verbState.f.state();
  const id = interrupted.requests.at(-1)!.id;
  verbState.f.setState(interrupted);
  verbState.f.hook();
  expect(run('task-impl', { pr: 17, summary: 'Done' }).requestId).toBe(id);
  expect(verbState.f.state().requests).toHaveLength(2);
});

it('uses the existing GitHub reads for a healthy candidate publication', () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  expect(verbState.f.calls.filter(call => !call.patch)).toHaveLength(25);
});


it('recovers an uncertain comment POST by reading back and writes CHANGES canonically', () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign(); verbState.uncertain = 'comment';
  expect(() => review('changes')).toThrow('uncertain');
  const started = verbState.f.state().requests.findLast(r => r.command?.verb === 'review')!;
  expect(started.command).toMatchObject({ finishedAt: null, exit: null });
  expect(verbState.f.state().decisions).toHaveLength(1);
  verbState.uncertain = '';
  review('changes');
  expect(verbState.f.state().requests.find(r => r.id === started.id)!.command).toMatchObject({ startedAt: started.command!.startedAt, finishedAt: asymmetric.any(String), exit: 0 });
  expect(verbState.comments).toHaveLength(1);
  expect(verbState.comments[0].body).toContain(`Review: CHANGES @ ${data.candidateSha}`);
  expect(verbState.f.state().decisions[0].verdict).toBe('failed');
  expect(() => review('invalid')).toThrow();
});


it('requires comment readback and rejects a head change between decision and comment', () => {
  run('task-impl', { pr: 17, summary: 'Done' });
  assign(); verbState.readback = false;
  expect(() => review()).toThrow('comment readback');
  verbState.readback = true; review();
  afterIssueFactsSaved(state => {
    if (state.decisions.some(decision => decision.verdict === 'failed')) verbState.f.pull.head.sha = data.previousSha;
  });
  const changedReview = () => run('review', { pr: 17, verdict: 'changes', notes: 'New finding' }, data.actors.reviewer);
  expect(changedReview).toThrow(`head moved to ${data.previousSha}; wait for task-impl on it (task-status), then review that SHA`);
  vi.mocked(ownerTaskCheckout.bindTaskCheckout).mockImplementationOnce(() => { throw new Error('misleading binding refusal'); });
  expect(changedReview).toThrow('head changed since the original request');
  vi.mocked(ownerTaskCheckout.bindTaskCheckout).mockReset();
});


it('releases primary and decision ownership and assigns fresh identities without changing storage', () => {
  assign();
  const release = () => run('task-release', { targetRole: 'reviewer' }, data.actors.coordinator);
  const first = release(); expect(release().requestId).toBe(first.requestId);
  const old = verbState.f.state().decisionAssignments[0].id;
  assign(); expect(verbState.f.state().decisionAssignments[1].id).not.toBe(old);
  run('task-start');
  run('task-release', { targetRole: 'implementer' }, data.actors.coordinator);
  expect(() => run('task-start')).toThrow('owned');
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow(ownerVerbRefusal.VerbRefusal);
  assign('implementer', data.actors.implementer.sessionId);
  expect(verbState.f.state().assignment?.workCycle).toBe(2);
  expect(verbState.f.state().schemaVersion).toBe(1);
});


it('enforces roles, ownership, configured contracts, response identity and unambiguous releases', () => {
  expect(() => assign('reviewer', data.actors.implementer.sessionId)).toThrow('independent');
  expect(() => run('task-start', {}, data.actors.coordinator)).toThrow('Forbidden');
  expect(() => run('task-start', {}, { ...data.actors.implementer, sessionId: 'foreign' })).toThrow('owned');
  for (const command of ['task-assign', 'task-release', 'deliver']) {
    const fields = command === 'deliver' ? { pr: 17 } : { targetRole: 'implementer', ...(command === 'task-assign' ? { targetSession: 'other' } : {}) };
    expect(() => run(command, fields)).toThrow(ownerVerbRefusal.VerbRefusal);
  }
  expect(() => run('review', { pr: 17, verdict: 'approve', notes: 'Own review' })).toThrow('Forbidden');
  expect(() => review()).toThrow('owned');
  expect(() => run('task-release', { targetRole: 'missing' }, data.actors.coordinator)).toThrow('Exactly one');
  verbState.f.pull.number = 99;
  expect(() => run('task-impl', { pr: 17, summary: 'Done' })).toThrow('another PR');
  verbState.f.issues.get(8)!.number = 99;
  expect(() => run('task-start')).toThrow('another issue');
  delete verbState.f.config.githubReadiness;
  expect(() => run('task-start')).toThrow('GitHub readiness contract');
});


it('handles absent issue facts, result without green CI and coordinator decision role assignment', () => {
  coreStore(verbState.f.config).update((state, save) => {
    delete state!.issueFacts?.[verbState.f.issues.get(8)!.html_url];
    save(state!);
  });
  assign('implementer', data.actors.implementer.sessionId);
  expect(() => assign('acceptor')).toThrow('Current task-impl');
  run('task-impl', { pr: 17, summary: 'Initial result' }); assign(); review(); assign('acceptor');
  expect(verbState.f.state().decisionAssignments.at(-1)!.role).toBe('acceptor');
  verbState.f.checks[0].conclusion = 'failure';
  run('task-impl', { pr: 17, summary: 'Implemented, CI needs investigation' });
  expect(verbState.f.state().progress?.evidence).toHaveLength(1);
});


it('blocks delivery before readiness and confirms an uncertain merge without a duplicate', () => {
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow(ownerVerbRefusal.VerbRefusal);
  run('task-impl', { pr: 17, summary: 'Done' });
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('open, ready');
  verbState.f.pull.draft = false;
  verbState.f.config.githubReadiness!.taskDefaults!.outcomes.push({ id: 'CI', meaning: 'CI', source: 'ci', next: 'Fix CI', requiredForDelivery: true });
  verbState.f.checks[0].conclusion = 'failure';
  expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow(ownerVerbRefusal.VerbRefusal);
  verbState.f.checks[0].conclusion = 'success';
  verbState.uncertain = 'merge';
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
  expect(mergeCalls()).toHaveLength(1);
});


it('derives stable aliases, advances aliases with the cycle and derives configured thread links', () => {
  verbState.f.config.t3 = { environmentId: 'test-env' };
  coreStore(verbState.f.config).update((state, save) => {
    delete state!.bindings[sessionBindingKey('implementer', data.actors.implementer.sessionId, '8')];
    save(state!);
  });
  run('task-release', { targetRole: 'implementer' }, data.actors.coordinator);
  const second = assign('implementer', data.actors.implementer.sessionId);
  expect(second).toMatchObject({ alias: 'implementer-8-c2', start: { state: 'blocked' } });
  expect(assign('implementer', data.actors.implementer.sessionId)).toMatchObject({ alias: 'implementer-8-c2', requestId: second.requestId });
  expect(verbState.f.state().binding?.link).toBe('t3-thread://v2/test-env/builder');
  expect(run('task-start')).toMatchObject({ alias: 'implementer-8-c2' });
  expect(assign()).toMatchObject({ alias: 'reviewer-8-c2' });
  delete verbState.f.config.githubReadiness!.decisionRoles;
  expect(() => assign('unknown-role')).toThrow('no duplicate ownership');
});

it('preserves an explicit trusted-runtime checkout through worker publication', () => {
  vi.mocked(ownerTaskCheckout.bindTaskCheckout).mockClear();
  runTaskVerb(verbState.f.config, data.actors.implementer, { command: 'task-start', projectId: 'example', issue: 8 }, undefined, undefined, '/worker');
  const calls = vi.mocked(ownerTaskCheckout.bindTaskCheckout).mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls.every(call => call[4] === '/worker')).toBe(true);
});

it('persists the configured role alias as the single assignment owner and output name', () => {
  verbState.f.config.roles.reviewer.alias = 'rev';
  const assigned = assign();
  expect(assigned.alias).toBe('rev-8');
  expect(verbState.f.state().decisionAssignments[0].owner).toBe('rev-8');
  expect(assign().alias).toBe('rev-8');
});


it('delivers using the documented project route with a controlled GitHub boundary', () => {
  const f = useDocumentedConfig('project-merge-with-periodic-report');
  assign('implementer', data.actors.implementer.sessionId);
  run('task-start');
  f.checks[0].status = 'queued';
  run('task-impl', { pr: 17, summary: 'Documented project candidate' });
  assign();
  review();
  f.pull.draft = false;
  const deliver = () => run('deliver', { pr: 17 }, data.actors.coordinator);
  expect(deliver).toThrow(/CI|TASK-CHECK/i);
  expect(mergeCalls()).toHaveLength(0);
  f.checks[0].status = 'completed';
  expect(deliver()).toMatchObject({ merged: true, closed: true, head: data.candidateSha });
  expect(mergeCalls()).toHaveLength(1);
});
