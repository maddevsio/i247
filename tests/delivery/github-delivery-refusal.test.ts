import { readDeliverySnapshotResponse } from '../fixtures/input/delivery-snapshot-response.js';
import { data, fixtureFile, prepareDeliveryCandidate, run, verbState } from '../fixtures/task-verb-fixture.js';
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as child from 'node:child_process';
import { mergeGithubDelivery, requireWorkflowScope } from '../../src/delivery/github-delivery-refusal.js';
import { readinessForIssue } from '../../src/pr/pr-observation.js';
import { withGithubCommand } from '../../src/github/github-accounting.js';
import { VerbRefusal } from '../../src/model/verb-refusal.js';
import { invokeMain } from '../fixtures/main-fixture.js';
import { runCli } from '../../src/cli/cli.js';

const settings = () => readinessForIssue(verbState.f.config.githubReadiness!, 8);

it.each(['snapshot', 'rest'].flatMap(source => ['repo', '', 'repo, workflow', null, 'rename'].map(scopes => ({ source, scopes }))))('checks the active $source OAuth scope header $scopes before any readiness publication', ({ source, scopes }) => {
  prepareDeliveryCandidate();
  const transport = vi.mocked(child.execFileSync).getMockImplementation()!;
  const start = vi.mocked(child.execFileSync).mock.calls.length;
  vi.mocked(child.execFileSync).mockImplementation((command, args, options) => {
    if (args?.[1] === 'graphql') {
      const result = readDeliverySnapshotResponse(String(transport(command, args, options)));
      if (result.data.repository.pullRequest) result.data.repository.pullRequest.files.nodes = [{ path: scopes === 'rename' ? 'archived/check.yml' : '.github/workflows/check.yml', changeType: scopes === 'rename' ? 'RENAMED' : 'MODIFIED' }];
      const headers = source === 'snapshot' ? `HTTP/2 200\r\n${scopes === null ? 'Content-Type: application/json' : 'X-OAuth-Scopes: ' + scopes}\r\n\r\n` : '';
      return headers + JSON.stringify(result);
    }
    if (String(args?.[1]).includes('/files?')) return JSON.stringify([{ filename: scopes === 'rename' ? 'archived/check.yml' : '.github/workflows/check.yml', previous_filename: '.github/workflows/check.yml' }]);
    if (args?.[1] === 'repos/maddevsio/i247' && args.includes('--include')) return scopes === null ? 'HTTP/2 200\r\n\r\n{"default_branch":"main"}' : `HTTP/2 200\r\nX-OAuth-Scopes: ${scopes}\r\n\r\n{"default_branch":"main"}`;
    return transport(command, args, options);
  });
  if (scopes === 'repo' || scopes === '' || scopes === 'rename') {
    expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow('token lacks workflow scope');
    const calls = vi.mocked(child.execFileSync).mock.calls.slice(start);
    expect(calls.some(call => call[1]?.includes('PATCH') || call[1]?.includes('PUT') || call[1]?.[0] === 'pr')).toBe(false);
  } else expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true });
});

it.each([
  ['GraphQL: refusing to allow an OAuth App to create or update workflow without workflow scope (mergePullRequest)', 'gh auth refresh'],
  ['not mergeable', 'resolve conflicts'],
  ['protected branch', 'required checks and reviews'],
  ['private credential detail', 'outcome is unknown'],
])('refuses recorded merge failure with sanitized recovery: %s', (stderr, expected) => {
  vi.mocked(child.execFileSync).mockImplementation(() => { throw Object.assign(new Error('private stack'), { stderr }); });
  expect(() => mergeGithubDelivery(settings(), 17, data.candidateSha)).toThrow(VerbRefusal);
  expect(() => mergeGithubDelivery(settings(), 17, data.candidateSha)).toThrow(expected);
  expect(() => mergeGithubDelivery(settings(), 17, data.candidateSha)).toThrow('accounting unavailable');
});

it('retains published decisions and CI after merge refusal and retries without manual state repair', async () => {
  prepareDeliveryCandidate();
  verbState.f.pull.body = 'Refresh the current candidate presentation before delivery.';
  const before = verbState.f.state();
  const restore = rejectMerge(Object.assign(new Error('private stack'), { stderr: 'workflow without workflow scope' }));
  await withGithubCommand(() => {
    expect(() => run('deliver', { pr: 17 }, data.actors.coordinator)).toThrow(/PATCH repos\/maddevsio\/i247\/pulls\/17 \(completed\).*pr merge 17 \(attempted \(outcome unknown\)\)/);
  });
  expect(verbState.f.state().progress).toEqual(before.progress);
  expect(verbState.f.state().decisions).toEqual(before.decisions);
  expect(verbState.f.state().delivery).toBeUndefined();
  const output = vi.fn<(text: string) => void>();
  await runCli(['task-status', '--config', fixtureFile.path, '--issue', '8', '--format', 'json'], output);
  expect(JSON.parse(output.mock.calls[0][0]) as unknown).toHaveProperty(['ci', 'status'], 'success');
  restore();
  expect(run('deliver', { pr: 17 }, data.actors.coordinator)).toMatchObject({ merged: true, closed: true });
});

it('preserves a shared transient merge refusal and scope observations use bounded pagination', () => {
  rejectMerge(new VerbRefusal('retry the same command after 30s'));
  expect(() => mergeGithubDelivery(settings(), 17, data.candidateSha)).toThrow('retry the same command after 30s');
  expect(() => requireWorkflowScope(settings(), 17)).not.toThrow();
});

it('renders a recorded gh merge refusal as exit 2 with one public line and no stack', async () => {
  prepareDeliveryCandidate();
  rejectMerge(Object.assign(new Error('private stack'), { stderr: 'GraphQL: workflow without workflow scope (mergePullRequest)' }));
  writeFileSync(fixtureFile.path, JSON.stringify(verbState.f.config));
  const result = await invokeMain(['deliver', '--config', fixtureFile.path, '--role', 'coordinator', '--session', 'director', '--issue', '8', '--pr', '17']);
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('gh auth refresh -h github.com -s workflow');
  expect(result.stderr).not.toContain('private stack');
  expect(result.stderr.trim().split('\n')).toHaveLength(2);
});

function rejectMerge(error: Error) {
  const execute = vi.mocked(child.execFileSync);
  const previous = execute.getMockImplementation()!;
  execute.mockImplementation((...call) => {
    if (call[1]?.[0] === 'pr') throw error;
    return previous(...call);
  });
  return () => execute.mockImplementation(previous);
}

it('skips scope reads for ordinary files in a workflow-free PR', () => {
  vi.mocked(child.execFileSync).mockReturnValue(JSON.stringify([{ filename: 'src/main.ts' }]));
  requireWorkflowScope(settings(), 17);
  expect(vi.mocked(child.execFileSync).mock.calls.at(-1)![1]).toContain('repos/maddevsio/i247/pulls/17/files?per_page=100&page=1');
});
