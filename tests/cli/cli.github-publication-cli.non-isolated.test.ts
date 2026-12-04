import { useGithubCliFixture } from '../fixtures/github-cli-fixture.js';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import * as cli from '../../src/cli/cli.js';
import * as commandReceipts from '../../src/cli/command-receipt.js';
import { observePr, readinessForIssue } from '../../src/pr/pr-observation.js';
import { prStatus } from '../../src/pr/pr-status.js';
import * as fixture from '../fixtures/fixture.js';
import { taskUrl } from '../fixtures/github-fixture.js';

const { githubCliState, request, startup } = useGithubCliFixture();


it('delivers through mandatory current-table gate, with exact candidate and explicit configured scope', async () => {
  githubCliState.f.config.githubReadiness!.taskDefaults!.outcomes[0].source = 'ci';
  const configPath = join(githubCliState.dir, 'factory.yaml'); fs.writeFileSync(configPath, stringify(githubCliState.f.config));
  const args = ['--config', configPath, '--pr', '17', '--issue', '8', '--format', 'json'];
  const output: string[] = [];
  const write = (value: string) => { output.push(value); };
  expect(() => cli.runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Delivery blocked');
  await cli.runCli(['--format', 'json', ...args, '--role', 'implementer', '--session', 'builder', 'pr-check'], write);
  expect(JSON.parse(output.at(-1)!)).toMatchObject({ ready: true, changed: false });
  await cli.runCli(['--format', 'json', ...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', 'task-deliver'], write);
  expect(JSON.parse(output.at(-1)!) as unknown).toHaveProperty(['ready'], true);
  for (const extras of [[], ['--sha', 'bad']]) expect(() => cli.runCli(['--format', 'json', ...args, ...extras, '--role', 'implementer', '--session', 'builder', 'task-deliver'], write)).toThrow(/schema-valid input|exact full SHA/);
  expect(() => cli.runCli(['--format', 'json', ...args, '--sha', 'b'.repeat(40), '--role', 'implementer', '--session', 'builder', 'task-deliver'], write)).toThrow('Delivery blocked');
  expect(() => cli.runCli(['--format', 'json', ...args, '--contract', 'ci-cache', '--role', 'implementer', '--session', 'builder', 'pr-check'], write)).toThrow('Unknown option');
});


it('supports guarded prose input through the publisher CLI and rejects incomplete/invalid guards', async () => {
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--pr', '17', '--issue', '8', '--format', 'json'];
  const write = vi.fn<(value: string) => void>();
  const prose = join(githubCliState.dir, 'prose.md'); fs.writeFileSync(prose, 'Concise owner/stop/next. Evidence: '+taskUrl());
  const hash = prStatus(readinessForIssue(githubCliState.f.config.githubReadiness!, 8), observePr(readinessForIssue(githubCliState.f.config.githubReadiness!, 8), 17)).bodyHash;
  expect(() => cli.runCli(['--format', 'json', ...args, '--prose-file', prose, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('both');
  expect(() => cli.runCli(['--format', 'json', ...args, '--expected-body-hash', hash, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('both');
  expect(() => cli.runCli(['--format', 'json', ...args, '--prose-file', prose, '--expected-body-hash', 'bad', '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write)).toThrow('SHA-256');
  await cli.runCli(['--format', 'json', ...args, '--prose-file', prose, '--expected-body-hash', hash, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(JSON.parse(write.mock.calls[0][0]) as unknown).toHaveProperty(['changed'], true);
});


it('renders write and guarded gate results in text using synthetic owned GitHub state', async () => {
  githubCliState.f.issues.get(8)!.body += '\nRequirements updated by the author.\n';
  const file = request({ projectId: 'example', issue: 8, requestId: 'text-reconcile', expectedVersion: 1, action: 'reconcile' });
  const outputs: string[] = [];
  const write = (value: string) => outputs.push(value);
  await cli.runCli([...startup(), '--input-file', file, 'github-call', 'github.update'], write);
  expect(outputs.pop()).toContain('task-update recorded');
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--pr', '17', '--issue', '8'];
  for (const command of ['pr-check', 'task-deliver']) {
    expect(() => cli.runCli([...args, '--sha', fixture.candidateSha, '--role', 'implementer', '--session', 'builder', command], write)).toThrow('Delivery blocked');
    expect(outputs.pop()).toContain(`${command} ❔ blocked`);
  }
  await cli.runCli([...args, '--role', 'implementer', '--session', 'builder', 'pr-status-update'], write);
  expect(outputs.pop()).toContain('pr-status-update');
  const state = githubCliState.f.state();
  state.decisionAssignments.push({ id: 'text-review', role: 'reviewer', owner: 'independent', sessionId: 'reviewer', reference: taskUrl(), scope: ['SCOPE'], workCycle: 1, at: state.updatedAt, active: true });
  githubCliState.f.setState(state, githubCliState.f.issues.get(8)!.body);
  const decision = request({ projectId: 'example', issue: 8, requestId: 'text-verdict', expectedVersion: state.version, action: 'record', assignmentId: 'text-review', purpose: 'review', pr: 17, sha: fixture.candidateSha, workCycle: 1, scope: ['SCOPE'], verdict: 'passed', evidence: [taskUrl()], reason: 'Independent synthetic proof' });
  await cli.runCli(['--config', join(githubCliState.dir, 'config.yaml'), '--role', 'reviewer', '--session', 'reviewer', '--input-file', decision, 'github-call', 'github.decision'], write);
  expect(outputs.pop()).toContain('task-decision');
});


it.each(['pr-status-update', 'pr-check', 'task-deliver'])('requires trusted startup identity before %s reads or writes', command => {
  const args = ['--config', join(githubCliState.dir, 'config.yaml'), '--pr', '17', '--issue', '8'];
  for (const identity of [[], ['--role', 'implementer'], ['--session', 'builder'], ['--role', ' ', '--session', 'builder'], ['--role', 'implementer', '--session', ' ']]) {
    expect(() => cli.runCli([...args, ...identity, command], vi.fn())).toThrow(/schema-valid input|i247 .*--role/);
  }
  expect(() => cli.runCli([command], vi.fn())).toThrow(/schema-valid input/);
  expect(() => cli.runCli([...args, ...(command === 'task-deliver' ? ['--sha', fixture.candidateSha] : []), '--role', 'reviewer', '--session', 'reviewer', command], vi.fn())).toThrow('Forbidden: github.update');
  expect(githubCliState.f.calls).toEqual([]);
});


it.each(['pr-status-update', 'pr-check', 'task-deliver'])('refuses %s before publication while another actor is unfinished', command => {
  const state = githubCliState.f.state();
  state.requests.push(commandReceipts.commandReceipt(fixture.actors.reviewer, { verb: 'review', issue: 8, pr: 17, head: fixture.candidateSha, alias: 'reviewer-8', recovery: 'Repeat review' }, {}, state.updatedAt));
  githubCliState.f.setState(state);
  const output = vi.fn<(text: string) => void>();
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
