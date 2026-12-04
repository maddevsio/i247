import { githubAccountingSnapshot, withGithubCommand } from '../../src/github/github-accounting.js';
import { asymmetric } from '../fixtures/assertions/asymmetric.js';
import { assign, configured, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { readinessForIssue, observePr } from '../../src/pr/pr-observation.js';
import { prStatus } from '../../src/pr/pr-status.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as githubProcess from '../../src/github/github-process.js';
import * as fs from 'node:fs';
import * as yaml from 'yaml';
import { desiredScenario } from '../fixtures/operational-config-fixture.js';
import { runCli } from '../../src/cli/cli.js';
import * as configFile from '../../src/config/config-file.js';
import * as graphql from '../../src/github/github-graphql.js';
import * as released from '../../src/task/writer-release.js';
import * as ownerTaskStatus from '../../src/task/task-status.js';

it('assigns and releases through an alternative role with explicit operation permissions', () => {
  const config = verbState.f.config;
  config.roles.planner = { ...config.roles.coordinator, permissions: ['github.update', 'task.assign', 'task.release'] };
  const actor = { role: 'planner', sessionId: 'planning-session' };
  const fields = { targetRole: 'reviewer', targetSession: 'independent-session' };
  expect(run('task-assign', fields, actor).command).toBe('task-assign');
  const state = verbState.f.state();
  expect(state.decisionAssignments[0]).toMatchObject({ active: true, role: 'reviewer', sessionId: 'independent-session' });
  expect(() => run('task-assign', { ...fields, targetSession: 'competing-session' }, actor)).toThrow('already assigned');
  expect(run('task-release', { targetRole: 'reviewer' }, actor).command).toBe('task-release');
  expect(verbState.f.state().decisionAssignments[0].active).toBe(false);
  expect(verbState.f.state().assignment).toEqual(state.assignment);
});

it.each(['task-assign', 'task-release'] as const)('requires transport and specific authority for %s before observations', command => {
  const config = verbState.f.config;
  const capability = command === 'task-assign' ? 'task.assign' : 'task.release';
  const fields = { targetRole: 'reviewer', targetSession: 'independent-session' };
  const before = verbState.f.calls.length;
  config.roles.coordinator.permissions = ['github.update'];
  const input = command === 'task-assign' ? fields : { targetRole: fields.targetRole };
  expect(() => run(command, input, data.actors.coordinator)).toThrow(`Forbidden: ${capability}`);
  config.roles.coordinator.permissions = [capability];
  expect(() => run(command, input, data.actors.coordinator)).toThrow('Forbidden: github.update');
  expect(verbState.f.calls).toHaveLength(before);
});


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
  expect(ownerTaskStatus.projectTaskStatus(verbState.f.config.githubReadiness!, 8).requirementsCurrent).toBe(true);
  verbState.f.issues.get(8)!.body += '\nAnother requirement.\n';
  expect(run('task-reconcile').requestId).not.toBe(result.requestId);
});



it.each(['reserve', 'graphqlReserve'] as const)('uses desired %s values for assignment and restores schema admission on unset', async key => {
  const s = desiredScenario();
  delete verbState.f.config.operational;
  fs.writeFileSync(s.file, yaml.stringify(verbState.f.config));
  vi.spyOn(released, 'requireReleasedWriter').mockReturnValue();
  const quota = { remaining: 999, limit: 5000, resets_at: '2026-11-11T14:33:00Z' };
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(key === 'graphqlReserve' ? quota : null);
  vi.mocked(githubProcess.githubCore).mockReturnValue(key === 'reserve' ? quota : null);
  const invoke = (command: string, value: string[] = []) => runCli(['config', command, '--config', s.file,
    '--role', 'coordinator', '--session', 'actual', '--key', `capacity.github.${key}`, ...value], () => {});
  const refresh = () => { verbState.f.config = configFile.loadConfig(s.file); };
  refresh();
  expect(() => assign()).toThrow(/GitHub.*reserve: 999 left/);
  expect(() => run('task-start')).not.toThrow();
  for (const value of ['-1', '1.5', 'true']) expect(() => invoke('set', ['--value', value])).toThrow();
  await invoke('set', ['--value', '999']);
  refresh();
  expect(() => assign()).not.toThrow();
  await invoke('unset');
  refresh();
  expect(() => assign('second')).toThrow(/GitHub.*reserve: 999 left/);
  expect(configFile.loadConfig(s.file).capacity.github[key]).toBe(1500);
});



it('blocks primary assignment before writes for backlog, waiting and missing ready while decisions remain assignable', () => {
  for (const labels of [['backlog', 'ready'], ['waiting', 'ready'], []]) {
    verbState.f.issues.get(8)!.labels = labels.map(name => ({ name }));
    expect(() => assign('implementer', 'new-worker')).toThrow(/backlog|waiting|ready label required/);
    expect(ownerTaskStatus.projectTaskStatus(verbState.f.config.githubReadiness!, 8).advisory.admission).toMatchObject({ state: 'no', next: asymmetric.stringMatching(/supervisor|coordinator/) });
  }
  expect(verbState.f.calls.some(c => c.patch)).toBe(false);
  verbState.f.issues.get(8)!.labels = [{ name: 'backlog' }];
  expect(assign().command).toBe('task-assign');
});
it('clears remerge re-check hints after publishing approval on the new head', () => {
  configured(); assign(); review();
  const base = 'c'.repeat(40);
  verbState.f.pull.base.sha = base;
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (command !== 'git') return transport(command, args, options);
    if (args!.includes('--remerge-diff')) return 'resolution patch';
    if (args![0] === 'show') return `${data.candidateSha} ${base}`;
    return args![1] === data.candidateSha ? 'd'.repeat(40) : base;
  });
  verbState.f.pull.head.sha = data.previousSha;
  verbState.f.ciSpy.mockReturnValue({ ...data.nativeCiEvidence(), candidate_sha: data.previousSha });
  run('task-impl', { pr: 17, summary: 'Resolved base merge' });
  const project = verbState.f.config;
  const settings = readinessForIssue({ ...project.githubReadiness!, root: project.root }, 8);
  expect(prStatus(settings, observePr(settings, 17)).next).toContain('range-diff');
  const result = run('review', { pr: 17, verdict: 'approve', notes: 'Re-checked resolved base merge' }, data.actors.reviewer);
  expect(result.next).not.toContain('Carry-over unavailable');
  expect(result.next).not.toContain('range-diff');
  expect(result.next).toContain('Accept');
});
it('includes selected launch hints and explicit notices while completing assignments', async () => {
  const runtime = await import('../../src/throttle/throttle-runtime.js');
  const candidate = { provider: 'opencode' as const, model: 'opencode-go/deepseek-v4.1-flash' };
  const launch = vi.spyOn(runtime, 'candidateLaunch').mockReturnValue({ candidate, reasons: ['codex below threshold until reset'], notice: null });
  expect(assign()).toMatchObject({ launch: { requestedProfile: verbState.f.config.roles.reviewer.profile, candidate, reason: asymmetric.stringContaining('codex below threshold until reset') },
    next: asymmetric.stringContaining(`capacity advisory selected ${JSON.stringify(candidate)}`) });
  launch.mockReturnValue({ candidate: null, reasons: [], notice: 'No candidate has verified quota; assignment proceeds' });
  expect(assign().next).toContain('No candidate has verified quota; assignment proceeds');
});


function legacyAssignmentComment(active: ReturnType<typeof data.canonicalState>) {
  const legacyRecord = { schemaVersion: 1, kind: 'assignment', requestId: active.assignment!.id,
    owner: active.assignment!.owner, workCycle: 1, role: 'implementer', issue: active.issue, requirements: active.requirements };
  return { id: 1, user: { login: verbState.f.config.githubReadiness!.bodyWriter }, created_at: active.updatedAt,
    html_url: active.issue + '#issuecomment-1', body: '<!-- project-24-7:assignment:v1 -->\n```json\n' + JSON.stringify(legacyRecord) + '\n```' };
}

function mockSlotIssueList() {
  const { issues } = verbState.f;
  const transport = vi.mocked(execFileSync).getMockImplementation()!;
  vi.mocked(execFileSync).mockImplementation((command, args, options) => {
    if (String(args?.[1]).includes('/issues?state=open&')) {
      const counts = new Map<number, unknown>([[8, 1], [11, 0], [12, 0], [18, 0], [15, '0']]);
      return JSON.stringify([
        ...[...issues.values()].map(issue => ({ ...issue, comments: counts.get(issue.number) })),
        { ...issues.get(18)!, number: 19, body: null, comments: null },
      ]);
    }
    return transport(command, args, options);
  });
}

it.each([false, true])('enforces capacity across incompatible issue templates (legacy: %s)', legacy => {
  const { config, issues, state, calls, comments } = verbState.f;
  mockSlotIssueList();
  const sections = ['Результат', 'Контекст', 'Критерии', 'Проверка'];
  config.githubReadiness!.taskSections = sections;
  const targetBody = sections.map(section => `## ${section}\n\nТребование.\n`).join('\n');
  issues.get(11)!.body = targetBody;
  issues.get(18)!.body = 'Old issue without headings';
  const active = data.canonicalState();
  const comment = legacyAssignmentComment(active);
  if (legacy) {
    issues.get(8)!.body = 'Old issue with a legacy assignment';
    comments.set(8, [comment]);
  }
  config.tasks.maxActive = 1;
  const fields = { issue: 11, targetRole: 'implementer', targetSession: 'another-worker' };
  const refuse = (reason: string, issue = fields.issue) => {
    void withGithubCommand(() => {
      expect(() => run('task-assign', { ...fields, issue }, data.actors.coordinator)).toThrow(reason);
      expect(githubAccountingSnapshot().writes).toBe(0);
    });
  };
  refuse('Implementer slots full');
  const commentReads = calls.flatMap(({ endpoint }) => endpoint.match(/\/issues\/(\d+)\/comments\?/)?.[1] ?? []);
  expect(commentReads).toEqual(legacy ? ['8', '13', '14', '15', '19'] : ['13', '14', '15', '19']);
  config.tasks.maxActive = 2;
  const oldBody = issues.get(18)!.body;
  issues.get(18)!.body = oldBody + '\n<!-- project-24-7:metadata:start -->';
  refuse('Malformed or duplicate managed metadata markers');
  issues.get(18)!.body = oldBody;
  if (legacy) {
    comments.set(8, [comment, { ...comment, id: 2 }]);
    refuse('Legacy ownership is ambiguous');
    comments.set(8, [{ ...comment, body: comment.body.replace(active.issue, issues.get(18)!.html_url) }]);
    refuse('Legacy ownership is ambiguous');
    comments.set(8, [comment]);
  } else {
    active.assignment!.role = 'unknown-worker';
    verbState.f.setState(active);
    refuse('Active assignment has unknown role');
    issues.get(8)!.body = issues.get(8)!.body.replace('"schemaVersion": 1', '"schemaVersion": 2');
    refuse('metadata written by a newer factory');
    active.assignment!.role = 'implementer';
    verbState.f.setState(active);
  }
  refuse('Issue lacks configured task sections', 12);
  expect(run('task-assign', fields, data.actors.coordinator).command).toBe('task-assign');
  const assigned = state(11).assignment!;
  expect(assigned).toMatchObject({ active: true, sessionId: 'another-worker' });
  calls.length = 0;
  expect(run('task-assign', fields, data.actors.coordinator).command).toBe('task-assign');
  expect(state(11).assignment).toEqual(assigned);
  expect(calls.some(call => call.patch)).toBe(false);
  delete config.tasks.maxActive;
  issues.get(12)!.body = targetBody;
  expect(run('task-assign', { ...fields, issue: 12, targetSession: 'third-worker' }, data.actors.coordinator).command).toBe('task-assign');
});
