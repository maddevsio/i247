import { assign, configured, data, review, run, verbState } from '../fixtures/task-verb-fixture.js';
import { readinessForIssue, observePr } from '../../src/pr/pr-observation.js';
import { prStatus } from '../../src/pr/pr-status.js';
import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import * as githubProcess from '../../src/github/github-process.js';
import * as fs from 'node:fs';
import * as yaml from 'yaml';
import { operationalScenario } from '../fixtures/operational-config-fixture.js';
import { runCli } from '../../src/cli/cli.js';
import * as configFile from '../../src/config/config-file.js';
import * as graphql from '../../src/github/github-graphql.js';
import * as released from '../../src/github/writer-release.js';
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



it.each(['reserve', 'graphqlReserve'] as const)('uses operational %s overrides for assignment and restores tracked admission on unset', key => {
  const s = operationalScenario();
  verbState.f.config.projects.example.operational = s.config.projects.example.operational;
  fs.writeFileSync(s.file, yaml.stringify(verbState.f.config));
  const tracked = fs.readFileSync(s.file, 'utf8');
  vi.spyOn(released, 'requireReleasedWriter').mockReturnValue();
  const quota = { remaining: 999, limit: 5000, resets_at: '2026-11-11T14:33:00Z' };
  vi.spyOn(graphql, 'githubGraphqlQuota').mockReturnValue(key === 'graphqlReserve' ? quota : null);
  vi.mocked(githubProcess.githubCore).mockReturnValue(key === 'reserve' ? quota : null);
  const invoke = (command: string, value: string[] = []) => runCli(['config', command, '--config', s.file,
    '--project', 'example', '--role', 'coordinator', '--session', 'actual', '--key', `capacity.github.${key}`, ...value], () => {});
  const refresh = () => { verbState.f.config = configFile.loadConfig(s.file); };
  refresh();
  expect(() => assign()).toThrow(/GitHub.*reserve: 999 left/);
  expect(() => run('task-start')).not.toThrow();
  for (const value of ['-1', '1.5', 'true']) expect(() => invoke('set', ['--value', value])).toThrow();
  invoke('set', ['--value', '999']);
  refresh();
  expect(() => assign()).not.toThrow();
  invoke('unset');
  refresh();
  expect(() => assign('second')).toThrow(/GitHub.*reserve: 999 left/);
  expect(fs.readFileSync(s.file, 'utf8')).toBe(tracked);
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
  const project = verbState.f.config.projects.example;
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
  expect(assign().next).toContain(`codex below threshold until reset → launch ${JSON.stringify(candidate)}`);
  launch.mockReturnValue({ candidate: null, reasons: [], notice: 'No candidate has verified quota; assignment proceeds' });
  expect(assign().next).toContain('No candidate has verified quota; assignment proceeds');
});
