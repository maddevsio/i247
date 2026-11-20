import { expect, it, vi } from 'vitest';
import { githubGraphqlInputSchema, readGithubInput } from '../fixtures/input/github-request.js';
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));
import { writeFileSync } from 'node:fs';
import { runTaskNew } from '../../src/task/task-new.js';
import { runTaskEdit } from '../../src/task/task-edit.js';
import { readBodyState } from '../../src/publication/github-body.js';
import { nativeTaskCase, taskSource } from '../fixtures/task-native-command-fixture.js';

function createNativeTask(s: Parameters<Parameters<typeof nativeTaskCase>[0]>[0]) {
  const write = (text: string) => s.output.push(text);
  runTaskNew(s.values, ['task-new'], write);
  return write;
}

it('creates native tasks with a safe pending label, completes native readback then admits and retries without duplicate creation', () => nativeTaskCase(s => {
    const write = createNativeTask(s);
    expect(s.native.issueType?.name).toBe('Task');
    expect(s.native.issueFieldValues.nodes[0].value).toBe('High');
    expect(s.issue.labels).toEqual([{ name: 'ready' }]);
    expect(s.issue.body).not.toContain('| Parent |');
    expect(s.issue.body).toContain('## Problem / goal');
    expect(s.calls.filter(call => call.includes('--method POST repos/'))).toHaveLength(1);
    const creation = s.execute.mock.calls.find(call => call[1]?.includes('POST') && !call[1]?.includes('graphql'))!;
    expect(JSON.parse(String((creation[2] as { input: string }).input)) as unknown).toHaveProperty('labels', ['waiting']);
    const state = readBodyState(s.issue.body, s.issue.html_url)!;
    expect(state.requests[0].command?.finishedAt).not.toBeNull();
    runTaskNew(s.values, ['task-new'], write);
    expect(s.calls.filter(call => call.includes('--method POST repos/'))).toHaveLength(1);
}));

it('edits type and requirements using native metadata, and dry-runs remain read-only', () => nativeTaskCase(s => {
    const write = createNativeTask(s);
    const before = s.issue.body;
    const values = { config: s.values.config, project: 'example', role: 'coordinator', session: 'coordinator-session', issue: '90', state: 'auto', type: 'Bug', format: 'json' };
    runTaskEdit({ ...values, 'dry-run': true }, ['task-edit'], write);
    expect(s.issue.body).toBe(before);
    expect(s.native.issueType?.name).toBe('Task');
    expect(JSON.parse(s.output.at(-1)!) as unknown).toHaveProperty('changes', [{ kind: 'type', issue: 'issue-90', from: 'task', to: 'bug' }]);
    runTaskEdit(values, ['task-edit'], write);
    expect(s.native.issueType?.name).toBe('Bug');
    expect(s.issue.labels).toEqual([{ name: 'ready' }]);
    writeFileSync(s.input, taskSource.replace('Result.', 'Changed result.'));
    runTaskEdit({ ...values, 'input-file': s.input }, ['task-edit'], write);
    expect(s.issue.body).toContain('Changed result.');
    expect(readBodyState(s.issue.body, s.issue.html_url)!.requirements.snapshot).toContain('Result.');
}));

it('retains an uncertain native creation and resumes the same intent without another issue or duplicate scalar write', () => nativeTaskCase(s => {
  const execute = s.execute.getMockImplementation()!;
  let failed = false;
  s.execute.mockImplementation((command, args, options) => {
    const result = execute(command, args, options);
    const query = args!.includes('graphql') ? readGithubInput(options, githubGraphqlInputSchema).query : '';
    if (!failed && query.includes('mutation') && query.includes('setIssueFieldValue')) { failed = true; throw new Error('Uncertain native response'); }
    return result;
  });
  const write = (text: string) => s.output.push(text);
  expect(() => runTaskNew(s.values, ['task-new'], write)).toThrow('Uncertain native response');
  expect(s.issue.labels).toEqual([{ name: 'waiting' }]);
  expect(readBodyState(s.issue.body, s.issue.html_url)!.requests[0].command?.finishedAt).toBeNull();
  runTaskNew(s.values, ['task-new'], write);
  expect(s.issue.labels).toEqual([{ name: 'ready' }]);
  expect(s.calls.filter(call => call.includes('--method POST repos/'))).toHaveLength(1);
  const scalarMutations = s.execute.mock.calls.filter(call => call[1]!.includes('graphql') && readGithubInput(call[2], githubGraphqlInputSchema).query.includes('setIssueFieldValue'));
  expect(scalarMutations).toHaveLength(1);
}));

it('refuses an edit without state before changing task metadata', () => nativeTaskCase(s => {
  runTaskNew(s.values, ['task-new'], () => undefined);
  const before = s.issue.body;
  expect(() => runTaskEdit({ config: s.values.config, project: 'example', role: 'coordinator', session: 'coordinator-session', issue: '90', 'input-file': '' }, ['task-edit'], () => undefined)).toThrow('task-edit requires --state auto|backlog; current state: ready');
  expect(s.issue.body).toBe(before);
}));

it('preserves a concurrent body edit during native creation and keeps its receipt unfinished', () => nativeTaskCase(s => {
  const transport = s.execute.getMockImplementation()!;
  s.execute.mockImplementation((command, args, options) => {
    const response = transport(command, args, options);
    if (args?.includes('graphql') && readGithubInput(options, githubGraphqlInputSchema).query.includes('setIssueFieldValue')) s.issue.body += '\nExternal change.';
    return response;
  });
  expect(() => runTaskNew(s.values, ['task-new'], () => undefined)).toThrow('changed during native publication');
  expect(s.issue.body).toContain('External change.');
  expect(s.issue.labels).toEqual([{ name: 'waiting' }]);
  expect(readBodyState(s.issue.body, s.issue.html_url)!.requests[0].command?.finishedAt).toBeNull();
}));

it.each(['body', 'labels'])('refuses completion after concurrent %s changes during a native edit', field => nativeTaskCase(s => {
  runTaskNew(s.values, ['task-new'], () => undefined);
  const original = s.execute.getMockImplementation()!;
  s.execute.mockImplementation((command, args, options) => {
    const response = original(command, args, options);
    if (args?.includes('graphql') && readGithubInput(options, githubGraphqlInputSchema).query.includes('updateIssue')) {
      if (field === 'body') s.issue.body += '\nConcurrent requirements.';
      else s.issue.labels.push({ name: 'external' });
    }
    return response;
  });
  const values = { config: s.values.config, project: 'example', role: 'coordinator', session: 'coordinator-session', issue: '90', state: 'auto', type: 'Bug' };
  expect(() => runTaskEdit(values, ['task-edit'], () => undefined)).toThrow('Issue changed during native edit');
  expect(s.native.issueType?.name).toBe('Bug');
  expect(readBodyState(s.issue.body, s.issue.html_url)!.requests.at(-1)!.command?.finishedAt).toBeNull();
  if (field === 'body') expect(s.issue.body).toContain('Concurrent requirements.');
  else expect(s.issue.labels).toContainEqual({ name: 'external' });
}));
