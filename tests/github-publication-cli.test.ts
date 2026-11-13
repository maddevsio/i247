import { githubCliState, request, startup } from './github-cli-fixture.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../src/cli.js';
import * as commandReceipts from '../src/command-receipt.js';
import { observePr, readinessForIssue } from '../src/pr-observation.js';
import { prStatus } from '../src/pr-status.js';
import * as fixture from './fixture.js';
import { taskUrl } from './github-fixture.js';


it('delivers through mandatory current-table gate, with exact candidate and explicit configured scope', () => {
  githubCliState.f.config.projects.example.githubReadiness!.taskDefaults!.outcomes[0].source = 'ci';
  const configPath = join(githubCliState.dir, 'factory.yaml'); fs.writeFileSync(configPath, stringify(githubCliState.f.config));
  const args = ['--config', configPath, '--project', 'example', '--pr', '17', '--issue', '8', '--format', 'json'];
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  expect(() => cli.runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Delivery blocked');
  cli.runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-check'], write);
  expect(JSON.parse(output.at(-1)!)).toMatchObject({ ready: true, changed: false });
  cli.runCli(['--format', 'json', ...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', 'task-deliver'], write);
  expect(JSON.parse(output.at(-1)!).ready).toBe(true);
  for (const extras of [[], ['--sha', 'bad']]) expect(() => cli.runCli(['--format', 'json', ...args, ...extras, '--role', 'implementer', '--session', 'builder', 'task-deliver'], write)).toThrow('exact full SHA');
  expect(() => cli.runCli(['--format', 'json', ...args, '--sha', 'b'.repeat(40), '--role', 'implementer', '--session', 'builder', 'task-deliver'], write)).toThrow('Delivery blocked');
  expect(() => cli.runCli(['--format', 'json', ...args, '--contract', 'ci-cache', '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Unknown option');
});


it('supports guarded prose input through the publisher CLI and rejects incomplete/invalid guards', () => {
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--project', 'example', '--pr', '17', '--issue', '8', '--format', 'json'];
  const write = vi.fn<(value: string) => void>();
  const prose = join(githubCliState.dir, 'prose.md'); fs.writeFileSync(prose, 'Concise owner/stop/next. Evidence: '+taskUrl());
  const hash = prStatus(readinessForIssue(githubCliState.f.config.projects.example.githubReadiness!, 8), observePr(readinessForIssue(githubCliState.f.config.projects.example.githubReadiness!, 8), 17)).bodyHash;
  expect(() => cli.runCli(['--format', 'json', ...args, '--prose-file', prose, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('both');
  expect(() => cli.runCli(['--format', 'json', ...args, '--expected-body-hash', hash, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('both');
  expect(() => cli.runCli(['--format', 'json', ...args, '--prose-file', prose, '--expected-body-hash', 'bad', '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('SHA-256');
  cli.runCli(['--format', 'json', ...args, '--prose-file', prose, '--expected-body-hash', hash, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(write.mock.calls[0][0]).changed).toBe(true);
});


it('renders write and guarded gate results in text using synthetic owned GitHub state', () => {
  const file = request({ projectId: 'example', issue: 8, requestId: 'text-reconcile', expectedVersion: 1, action: 'reconcile' });
  const outputs: string[] = [];
  const write = (value: string) => outputs.push(value);
  cli.runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], write);
  expect(outputs.pop()).toContain('task-update recorded');
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--project', 'example', '--pr', '17', '--issue', '8'];
  for (const command of ['pr-check', 'task-deliver']) {
    expect(() => cli.runCli([...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', command], write)).toThrow('Delivery blocked');
    expect(outputs.pop()).toContain(`${command} ❔ blocked`);
  }
  cli.runCli([...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(outputs.pop()).toContain('pr-status-update');
  const state = githubCliState.f.state();
  state.decisionAssignments.push({ id: 'text-review', role: 'reviewer', owner: 'independent', sessionId: 'reviewer', reference: taskUrl(), scope: ['SCOPE'], workCycle: 1, at: state.updatedAt, active: true });
  githubCliState.f.setState(state);
  const decision = request({ projectId: 'example', issue: 8, requestId: 'text-verdict', expectedVersion: state.version, action: 'record', assignmentId: 'text-review', purpose: 'review', pr: 17, sha: fixture.candidateSha, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Independent synthetic proof' });
  cli.runCli(['--config', join(githubCliState.dir, 'config.yaml'), '--project', 'example', '--role', 'reviewer', '--session', 'reviewer', '--input-file', decision, 'github-call', 'github.decision'], write);
  expect(outputs.pop()).toContain('task-decision');
});


it.each(['pr-status-update', 'pr-check', 'task-deliver'])('requires trusted startup identity before %s reads or writes', command => {
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--project', 'example', '--pr', '17', '--issue', '8'];
  for (const identity of [[], ['--role', 'implementer'], ['--session', 'builder'], ['--role', ' ', '--session', 'builder'], ['--role', 'implementer', '--session', ' ']]) {
    expect(() => cli.runCli([...args, ...identity, command], vi.fn())).toThrow(`i247 ${command} --project example --role <role> --session <thread> --pr 17 --issue 8`);
  }
  expect(() => cli.runCli([command], vi.fn())).toThrow(`i247 ${command} --project <project> --role <role> --session <thread> --pr <pr> --issue <issue>`);
  expect(() => cli.runCli([...args, ...(command === 'task-deliver' ? ['--sha', fixture.candidateSha] : []), '--role', 'observer', '--session', 'observer', command], vi.fn())).toThrow('Forbidden: github.update');
  expect(githubCliState.f.calls).toEqual([]);
});


it.each(['pr-status-update', 'pr-check', 'task-deliver'])('refuses %s before publication while another actor is unfinished', command => {
  const state = githubCliState.f.state();
  state.requests.push(commandReceipts.commandReceipt(fixture.actors.reviewer, { verb: 'review', issue: 8, pr: 17, head: fixture.candidateSha, alias: 'reviewer-8', recovery: 'Repeat review' }, {}, state.updatedAt));
  githubCliState.f.setState(state);
  const output = vi.fn();
  expect(() => cli.runCli([...startup(), '--pr', '17', '--issue', '8', ...(command === 'pr-status-update' ? [] : ['--sha', fixture.candidateSha]), command], output)).toThrow('wait for reviewer-8 review');
  expect(output).not.toHaveBeenCalled();
  expect(githubCliState.f.calls.some(c => c.patch)).toBe(false);
});


it.each(['pr-status-update', 'pr-check', 'task-deliver'])('refuses %s when a writer starts after initial admission', command => {
  let issueReads = 0;
  githubCliState.f.hook((endpoint, patch) => {
    if (patch || !endpoint.endsWith('/issues/8')) return;
    issueReads++;
    if (issueReads !== 2) return;
    const state = githubCliState.f.state();
    state.requests.push(commandReceipts.commandReceipt(fixture.actors.reviewer, { verb: 'review', issue: 8, pr: 17, head: fixture.candidateSha, alias: 'reviewer-8', recovery: 'Repeat review' }, {}, state.updatedAt));
    githubCliState.f.setState(state);
  });
  expect(() => cli.runCli([...startup(), '--pr', '17', '--issue', '8', ...(command === 'pr-status-update' ? [] : ['--sha', fixture.candidateSha]), command], vi.fn())).toThrow('wait for reviewer-8 review');
  expect(githubCliState.f.calls.some(c => c.patch)).toBe(false);
});
