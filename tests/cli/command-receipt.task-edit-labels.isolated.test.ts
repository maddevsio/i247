import { setNativePriority } from '../fixtures/native-fixture.js';
import { editing, template } from '../fixtures/task-edit-fixture.js';
import * as files from 'node:fs';
import { expect, it, vi } from 'vitest';
import * as commandLifecycle from '../../src/cli/command-receipt.js';
import * as githubGraphql from '../../src/github/github-graphql.js';
import { githubBodySchema } from '../fixtures/input/github-request.js';


it('keeps state transitions distinct and retries an interrupted backlog request with its original state', async () => {
  const s = editing();
  const supervisorArgs = s.args.map((a, i) => i === s.args.indexOf('--role') + 1 ? 'supervisor' : a);
  const run = (state: string) => s.run(['--state', state], supervisorArgs);
  await run('auto');
  s.f.hook((endpoint, patch) => {
    if (patch && endpoint.endsWith('/issues/8')) throw new Error('State PATCH interrupted');
  });
  expect(() => run('backlog')).toThrow('State PATCH interrupted');
  const started = s.f.state().requests.at(-1)!;
  expect(started.command!.finishedAt).toBeNull();
  expect(() => run('auto')).toThrow('repeat the original edit');
  s.f.hook();
  await run('backlog');
  expect(s.f.state().requests.at(-1)!.id).toBe(started.id);
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'backlog' }]);
  await run('auto');
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  expect(s.f.state().requests).toHaveLength(3);
});


it('refuses a backlog edit while a different task-edit receipt is unresolved', () => {
  const s = editing();
  const state = s.f.state();
  state.requests.push(commandLifecycle.commandReceipt({ role: 'coordinator', sessionId: 'root' },
    { verb: 'task-edit', issue: 8, pr: null, head: null, alias: 'coordinator', recovery: 'Repeat original auto edit' },
    { requirements: template }, '2026-11-11T14:00:00.000Z'));
  s.f.setState(state);
  expect(() => s.run(['--state', 'backlog'])).toThrow('Task edit is unconfirmed');
  expect(s.f.state().requests).toEqual(state.requests);
  expect(s.f.calls.some(call => call.patch)).toBe(false);
});


it.each([true, false])('edits never-assigned native creation metadata with input=%s', async header => {
  const s = editing();
  const state = s.f.state();
  state.assignment = null;
  state.binding = null;
  state.progress = null;
  s.f.setState(state);
  files.writeFileSync(s.input, header ? template : template.slice(template.indexOf('## ')));
  await s.run(['--format', 'json']);
  expect(s.f.state().assignment).toBeNull();
  expect(JSON.parse(s.output[0]) as unknown).toHaveProperty(['next'], 'Coordinator may assign task #8');
  expect(s.f.issues.get(8)!.body).toContain(template.trim());
});


it('refuses legacy header input without modifying the native task', () => {
  const s = editing();
  files.writeFileSync(s.input, '| Parent | #11 |\n\n' + template);
  const before = s.f.issues.get(8)!.body;
  expect(() => s.run()).toThrow('no header or preamble');
  expect(s.f.issues.get(8)!.body).toBe(before);
});

it('preserves unexpected failures rather than relabeling them as input refusals', () => {
  const s = editing();
  const failure = new TypeError('Internal edit failure');
  s.f.hook(() => { throw failure; });
  expect(() => s.run()).toThrow(failure);
});


it('uses project labels and input limits while editing existing tasks', async () => {
  const s = editing();
  const policy = s.f.config.policy;
  Object.assign(policy, { taskReadyLabel: 'available', taskWaitingLabel: 'dependent', taskBacklogLabel: 'later' });
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.config.priorities = [{ name: 'urgent', option: 'Urgent' }];
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  await s.run(['--dry-run', '--priority', 'urgent', '--format', 'json']);
  expect(JSON.parse(s.output.at(-1)!) as unknown).toHaveProperty(['labels'], ['ready', 'available']);
  policy.taskInputBytes = 5;
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  expect(() => s.run(['--dry-run'])).toThrow('Task input exceeds 5 bytes');
});


it('accepts canonical label casing on edit readback and reuses a completed case-only retry', async () => {
  const s = editing();
  s.f.config.policy.taskReadyLabel = 'Ready';
  files.writeFileSync(s.path, JSON.stringify(s.f.config));
  s.f.afterWrite(() => { for (const label of s.f.issues.get(8)!.labels) label.name = label.name.toLowerCase(); });
  await s.run();
  expect(s.f.issues.get(8)!.labels).toEqual([{ name: 'ready' }]);
  const requests = s.f.state().requests.length;
  await s.run();
  expect(s.f.state().requests).toHaveLength(requests);
});


it('replaces native Priority, retains unrelated labels and recovers a priority-only retry', async () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  task.labels = [{ name: 'ready' }, { name: 'custom' }];
  setNativePriority(s.f.native.issues.get(8)!, 'Low');
  const args = s.args.filter((_, i) => ![s.args.indexOf('--input-file'), s.args.indexOf('--input-file') + 1].includes(i));
  const before = task.body;
  expect(() => s.run(['--priority', 'urgent'], args)).toThrow('PRIORITY must be');
  expect(s.f.calls).toHaveLength(0);
  const execute = githubGraphql.githubGraphqlRequest;
  const interrupt = vi.spyOn(githubGraphql, 'githubGraphqlRequest').mockImplementation((query, ...rest) => {
    const result = execute(query, ...rest);
    if (query.includes('mutation') && query.includes('setIssueFieldValue')) throw new Error('Priority publication interrupted');
    return result;
  });
  expect(() => s.run(['--priority', 'medium', '--format', 'json'], args)).toThrow('Priority publication interrupted');
  interrupt.mockRestore();
  await s.run(['--priority', 'medium', '--format', 'json'], args);
  expect(task.labels.map(label => label.name).sort()).toEqual(['custom', 'ready']);
  expect(githubBodySchema.parse(JSON.parse(s.output[0])).body).toBe(before);
  const count = s.f.state().requests.length;
  await s.run(['--priority', 'medium'], args);
  expect(s.f.state().requests).toHaveLength(count);
  await s.run(['--priority', 'low'], args);
  expect(task.labels).toEqual([{ name: 'ready' }, { name: 'custom' }]);
});


it('leaves unrelated label capitalization untouched while completing a native Priority edit', async () => {
  const s = editing();
  const task = s.f.issues.get(8)!;
  task.labels.push({ name: 'Custom' });
  await s.run(['--priority', 'medium']);
  expect(task.labels.map(label => label.name)).toEqual(['Custom', 'ready']);
  expect(s.f.native.issues.get(8)!.issueFieldValues.nodes[0].value).toBe('Medium');
  const requests = s.f.state().requests.length;
  await s.run(['--priority', 'medium']);
  expect(s.f.state().requests).toHaveLength(requests);
});
