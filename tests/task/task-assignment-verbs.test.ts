import { assign, configured, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { expect, it, vi } from 'vitest';
import * as githubProcess from '../../src/github/github-process.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';



it('requires all assigned reviewers when configured before assigning the next purpose', () => {
  const settings = configured();
  verbState.f.config.roles.second = { ...verbState.f.config.roles.reviewer };
  settings.decisions!.review.roles.push('second');
  assign(); assign('second');
  review();
  expect(() => assign('acceptor')).toThrow('Earlier decision review');
  run('decide', { pr: 17, verdict: 'approve', notes: 'Independent second review' }, { role: 'second', sessionId: 'second' });
  expect(assign('acceptor').alias).toBe('acceptor-8');
});



it('reconciles changed requirements only for the owner and retains explicit retry receipts', () => {
  expect(() => run('task-reconcile')).toThrow('not changed');
  verbState.f.issues.get(8)!.body += '\nNew requirement.\n';
  expect(() => run('task-reconcile', {}, { ...data.actors.implementer, sessionId: 'foreign' })).toThrow('owned');
  expect(verbState.f.calls.filter(call => call.patch)).toHaveLength(0);
  const result = run('task-reconcile');
  expect(run('task-reconcile').requestId).toBe(result.requestId);
  expect(ownerTaskStatus.projectTaskStatus(verbState.f.config.projects.example.githubReadiness!, 8).requirementsCurrent).toBe(true);
  verbState.f.issues.get(8)!.body += '\nAnother requirement.\n';
  expect(run('task-reconcile').requestId).not.toBe(result.requestId);
});



it('enforces only the assigning project reserve and permits equality and unknown', () => {
  const core = { remaining: 999, limit: 5000, resets_at: '2026-11-11T14:33:00Z' };
  vi.mocked(githubProcess.githubCore).mockReturnValue(core);
  expect(() => assign()).toThrow('GitHub reserve: 999 left < 1000, resets 14:33');
  expect(() => run('task-start')).not.toThrow();
  verbState.f.config.projects.example.capacity.github.reserve = 999;
  expect(() => assign()).not.toThrow();
});



it('blocks primary assignment before writes for backlog, waiting and missing ready while decisions remain assignable', () => {
  for (const labels of [['backlog', 'ready'], ['waiting', 'ready'], []]) {
    verbState.f.issues.get(8)!.labels = labels.map(name => ({ name }));
    expect(() => assign('implementer', 'new-worker')).toThrow(/backlog|waiting|ready label required/);
    expect(ownerTaskStatus.projectTaskStatus(verbState.f.config.projects.example.githubReadiness!, 8).advisory.admission).toMatchObject({ state: 'no', next: expect.stringMatching(/supervisor|coordinator/) });
  }
  expect(verbState.f.calls.some(c => c.patch)).toBe(false);
  verbState.f.issues.get(8)!.labels = [{ name: 'backlog' }];
  expect(assign().command).toBe('task-assign');
});