import { githubGraphqlInputSchema, readGithubInput } from './input/github-request.js';
import { writeFileSync } from 'node:fs';
import { configuration } from './fixture.js';
import { temporaryDirectory } from './temp-directory.js';
import { execFileSync } from 'node:child_process';
import { afterEach, expect, vi } from 'vitest';
import type { NativeIssue } from '../../src/native/native-schema.js';
import type { NativeOperation, NativePlan } from '../../src/native/native-plan.js';
afterEach(() => vi.restoreAllMocks());

export const nativeRate = { cost: 1, remaining: 4999, resetAt: '2026-11-13T01:00:00Z' };
export const nativePage: { hasNextPage: boolean; endCursor: string | null } = { hasNextPage: false, endCursor: null };
export function nativeFixture(number = 1): NativeIssue {
  const connection = { nodes: [], pageInfo: { ...nativePage } };
  return { id: `issue-${number}`, number, url: `https://github.com/org/repo/issues/${number}`, state: 'OPEN', parent: null, issueType: null,
    blockedBy: structuredClone(connection), blocking: structuredClone(connection), subIssues: structuredClone(connection), issueFieldValues: structuredClone(connection) };
}
export function catalogFixture() {
  return { field: { id: 'priority', options: [{ id: 'urgent', name: 'Urgent' }, { id: 'high', name: 'High' }, { id: 'medium', name: 'Medium' }, { id: 'low', name: 'Low' }] }, types: [{ id: 'task', name: 'Task', isEnabled: true }, { id: 'bug', name: 'Bug', isEnabled: true }] };
}

export function nativePlanFixture(operations: NativeOperation[] = []): NativePlan {
  return { version: 1, repository: 'org/repo', revision: 'a'.repeat(40), configDigest: 'config', catalogDigest: 'catalog', operations,
    targets: { 'issue-1': { repository: 'org/repo', number: 1 } } };
}
export function nativeProcess(respond: (query: string, variables: Record<string, string>) => unknown) {
  vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
  const calls: { query: string; variables: Record<string, string> }[] = [];
  const execute = vi.mocked(execFileSync).mockReset().mockImplementation((_command, args, options) => {
    if (!args?.includes('graphql')) throw new Error('Unexpected non-GraphQL request');
    const request = readGithubInput(options, githubGraphqlInputSchema);
    calls.push(request);
    return JSON.stringify({ data: respond(request.query, request.variables) });
  });
  function expectReadOnly() {
    const writes = calls.filter(call => !call.query.startsWith('query'));
    expect(writes).toEqual([]);
  }
  return { calls, execute, expectReadOnly };
}

export function nativeProjectFixture(prefix: string) {
  const temp = temporaryDirectory(prefix);
  const config = configuration();
  config.root = temp.path; config.context = {};
  config.githubReadiness!.repository = 'org/repo';
  config.githubReadiness!.ciSource!.repository = 'org/repo';
  const configPath = `${temp.path}/factory.json`;
  writeFileSync(configPath, JSON.stringify(config));
  return { temp, config, configPath };
}

export function nativeTaskFixture(number: number, repository = 'maddevsio/i247'): NativeIssue {
  return { ...nativeFixture(number), url: `https://github.com/${repository}/issues/${number}`, issueType: { id: 'task', name: 'Task' } };
}

export function setNativePriority(issue: NativeIssue, name: string | null) {
  issue.issueFieldValues.nodes = name === null ? [] : [{ __typename: 'IssueFieldSingleSelectValue', field: { id: 'priority', name: 'Priority' }, optionId: name.toLowerCase(), value: name }];
  return issue;
}
